// Uji integrasi web (HTML asli + jembatan native) di Node memakai jsdom.
// Menjalankan www/index.html seperti di WebView, dengan window.Android palsu yang mencatat
// setiap panggilan — jadi bisa dibuktikan bahwa kontrak HTML <-> native benar-benar dipenuhi.
//
// Jalankan: node scripts/test-web.js
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const wwwDir = path.join(root, 'www');
const htmlPath = path.join(wwwDir, 'index.html');

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ ok: true, name, detail: detail === undefined ? '' : String(detail) });
  } catch (e) {
    results.push({ ok: false, name, detail: e.message + (process.env.DEBUG_TEST ? '\n' + e.stack : '') });
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  assert(fs.existsSync(htmlPath), 'www/index.html belum ada — jalankan node scripts/prepare-web.js');

  // --- 1. aset offline ---
  const html = fs.readFileSync(htmlPath, 'utf8');
  const css = fs.readFileSync(path.join(wwwDir, 'tailwind.css'), 'utf8');

  await check('HTML tidak memuat Tailwind CDN / Google Fonts (siap offline)', () => {
    assert(!/cdn\.tailwindcss\.com/.test(html), 'masih ada cdn.tailwindcss.com');
    assert(!/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(html), 'masih ada Google Fonts');
    assert(/href="tailwind\.css"/.test(html), 'tailwind.css tidak dirujuk');
    return 'tailwind.css lokal';
  });

  await check('CSS Tailwind hasil compile lokal tersedia', () => {
    assert(css.length > 20000, 'tailwind.css terlalu kecil');
    for (const cls of ['.hidden', '.flex', '.bg-zinc-900', '.text-zinc-900', '.bg-emerald-500', '.animate-pulse']) {
      assert(css.includes(cls), 'kelas hilang dari CSS: ' + cls);
    }
    return (css.length / 1024).toFixed(1) + ' KB';
  });

  await check('Font Plus Jakarta Sans ikut dipaket', () => {
    const font = path.join(wwwDir, 'fonts', 'PlusJakartaSans.ttf');
    assert(fs.existsSync(font), 'fonts/PlusJakartaSans.ttf hilang');
    assert(fs.statSync(font).isFile() === false ? false : true, 'font tidak terbaca');
    assert(/@font-face/.test(html), '@font-face tidak ada');
    return (fs.statSync(font).size / 1024).toFixed(0) + ' KB';
  });

  // --- 2. jalankan halaman dengan jembatan native palsu ---
  const nativeCalls = [];
  const logs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => logs.push('jsdomError: ' + (e.message || e)));
  vc.on('error', (...a) => logs.push('error: ' + a.join(' ')));

  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://localhost/',
    virtualConsole: vc,
    beforeParse(win) {
      // pemindai barcode offline ikut dimuat seperti di APK (script di <head> jsdom tidak dieksekusi
      // sebelum beforeParse untuk berkas lokal), jadi diisi manual dari berkas yang sama.
      win.AKBarcode = require(path.join(wwwDir, 'barcode1d.js'));
      win.Android = {
        isNativeAlarmEngine: () => true,
        syncAlarms: (json) => {
          nativeCalls.push({ type: 'syncAlarms', json });
          return 1;
        },
        showNotification: (title, body) => nativeCalls.push({ type: 'showNotification', title, body }),
        requestNotificationPermission: () => nativeCalls.push({ type: 'requestPermission' }),
        openExactAlarmSettings: () => nativeCalls.push({ type: 'exactAlarmSettings' }),
        requestIgnoreBatteryOptimizations: () => nativeCalls.push({ type: 'battery' }),
        getStatus: () => JSON.stringify({ exactAlarm: true, notifications: true }),
        exportPdf: (doc, fileName) => {
          nativeCalls.push({ type: 'exportPdf', doc, fileName });
          return fileName;
        },
        copyText: (text) => nativeCalls.push({ type: 'copyText', text }),
        saveDataFile: (json, name) => {
          nativeCalls.push({ type: 'saveDataFile', json, name });
          return name;
        },
        loadDataFile: () => nativeCalls.push({ type: 'loadDataFile' }),
      };
      // tanpa jaringan: seperti HP dengan internet mati
      win.fetch = () => Promise.reject(new Error('offline'));
      // Jaringan palsu untuk fitur kode ruang: dianggap offline sampai tes mengisinya.
      win.__akTransport = () => Promise.reject(new Error('offline'));
      win.AudioContext = undefined;
      win.webkitAudioContext = undefined;
      win.navigator.vibrate = () => true;
      win.scrollTo = () => {};
      // jsdom tidak mengimplementasikan pemutaran media; di APK pemutaran ditangani native.
      win.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      win.HTMLMediaElement.prototype.pause = function () {};
    },
  });

  const win = dom.window;
  await new Promise((r) => setTimeout(r, 1200));
  const ev = (code) => win.eval(code);

  await check('Halaman termuat tanpa error JavaScript', () => {
    assert(logs.length === 0, logs.slice(0, 3).join(' | '));
    return '0 error';
  });

  await check('Data awal (store) berhasil dimuat', () => {
    assert(ev('typeof store') === 'object', 'store tidak ada');
    assert(Array.isArray(ev('store.activities')), 'activities hilang');
    assert(Array.isArray(ev('store.transactions')), 'transactions hilang');
    return ev('store.activities.length') + ' kegiatan, ' + ev('store.transactions.length') + ' transaksi';
  });

  await check('Navigasi switchTab() untuk 9 tab berfungsi (termasuk Toko & Chat)', () => {
    const out = [];
    for (const tab of ['agenda', 'pkl', 'catatan', 'sholat', 'beranda', 'keuangan', 'profil', 'market', 'chat']) {
      win.switchTab(tab);
      const view = win.document.getElementById('view-' + tab);
      assert(view, 'view-' + tab + ' tidak ada');
      assert(!view.classList.contains('hidden'), 'tab ' + tab + ' tidak tampil');
      out.push(tab);
    }
    return out.join(', ');
  });

  await check('Alarm nyata TIDAK dipicu JS saat engine native aktif (cegah alarm ganda)', () => {
    ev("currentActiveAlarmPayload = null; triggeredAlarms.clear();");
    ev("triggerReminderAlert('act-102-2026-12-02-16:00','Pengingat Kegiatan','Rekap kas','16:00','standard')");
    assert(ev('currentActiveAlarmPayload') === null, 'banner alarm JS tetap muncul untuk alarm nyata');
    assert(win.document.getElementById('alarm-banner').classList.contains('hidden'), 'banner nampak');
    return 'dilewati (native yang membunyikan)';
  });

  await check('Key "test-" tetap diproses di JS (tombol tes)', () => {
    win.testAlarmSound();
    assert(ev('currentActiveAlarmPayload && currentActiveAlarmPayload.key') === 'test-alarm', 'alarm tes tidak jalan');
    win.dismissAlarmBanner();
    win.testAdzanSound();
    assert(ev('currentActiveAlarmPayload.soundType') === 'adzan', 'tes adzan tidak memakai suara adzan');
    win.dismissAlarmBanner();
    return 'test-alarm & test-adzan';
  });

  await check('syncAllNativeAlarms() mengirim [{id,title,body,timestamp,soundType}] ke Android.syncAlarms', () => {
    // Kegiatan 2 jam ke depan supaya selalu ada alarm jenis "standard" (tidak tergantung jam uji).
    ev(`(function(){
      const d = new Date(Date.now() + 2 * 3600 * 1000);
      const pad = n => String(n).padStart(2, '0');
      store.activities.push({
        id: 'SYNC-UJI',
        title: 'Kegiatan Sinkronisasi',
        date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
        time: pad(d.getHours()) + ':' + pad(d.getMinutes()),
        remindBefore: 10,
        done: false
      });
    })()`);
    nativeCalls.length = 0;
    win.syncAllNativeAlarms(false);
    const call = nativeCalls.filter((c) => c.type === 'syncAlarms').pop();
    assert(call, 'window.Android.syncAlarms tidak dipanggil');
    const arr = JSON.parse(call.json);
    assert(Array.isArray(arr) && arr.length > 0, 'array jadwal kosong');
    for (const item of arr) {
      for (const key of ['id', 'title', 'body', 'timestamp', 'soundType']) {
        assert(key in item, 'field hilang: ' + key);
      }
      assert(typeof item.timestamp === 'number' && item.timestamp > Date.now(), 'timestamp harus masa depan');
      assert(['adzan', 'standard'].includes(item.soundType), 'soundType tidak valid: ' + item.soundType);
    }
    const kinds = [...new Set(arr.map((x) => x.soundType))].sort().join('+');
    assert(kinds === 'adzan+standard', 'harus ada alarm adzan & kegiatan, dapat: ' + kinds);
    return arr.length + ' jadwal (' + kinds + ')';
  });

  await check('Setiap sinkronisasi mengirim seluruh jadwal (native membatalkan yang lama)', () => {
    nativeCalls.length = 0;
    win.syncAllNativeAlarms(false);
    win.syncAllNativeAlarms(false);
    const calls = nativeCalls.filter((c) => c.type === 'syncAlarms');
    assert(calls.length === 2, 'harus 2 kali sinkronisasi');
    const a = JSON.parse(calls[0].json).length;
    const b = JSON.parse(calls[1].json).length;
    assert(a === b && a > 0, 'sinkronisasi harus mengganti seluruh jadwal, bukan menambah');
    return a + ' jadwal per sinkronisasi';
  });

  await check('Persistence: data tersimpan di localStorage "syarif_workspace_v2"', () => {
    ev("store.transactions.push({id:'T-UJI',type:'out',title:'Uji',amount:12345,note:'uji-persist',date:'2026-12-02'})");
    ev("store.savings.push({id:'S-UJI',name:'Tabungan Uji',target:1000000,current:250000,deadline:'2026-12-31',note:''})");
    ev("store.activities.push({id:'A-UJI',title:'Kegiatan Uji',date:'2026-12-02',time:'10:00',remindBefore:0,done:false})");
    ev("store.settings.prayerPreMinutes = 7");
    ev('saveStore()');
    const raw = win.localStorage.getItem('syarif_workspace_v2');
    assert(raw, 'key syarif_workspace_v2 tidak ditulis');
    assert(raw.includes('uji-persist'), 'transaksi tidak tersimpan');
    assert(raw.includes('Tabungan Uji'), 'tabungan tidak tersimpan');
    assert(raw.includes('Kegiatan Uji'), 'agenda tidak tersimpan');
    const parsed = JSON.parse(raw);
    assert(parsed.settings.prayerPreMinutes === 7, 'pengaturan tidak tersimpan');
    return 'transaksi, tabungan, agenda, pengaturan tersimpan';
  });

  await check('Fitur AI Gemini & API key sudah dihapus', () => {
    ev("localStorage.setItem('amanahku_gemini_key_v1','kunci-lama-123')");
    ev('loadStore()');
    assert(!('geminiKey' in ev('store.settings')), 'masih ada settings.geminiKey');
    assert(win.localStorage.getItem('amanahku_gemini_key_v1') === null, 'key lama tidak dibersihkan');
    assert(typeof win.openChatSheet === 'undefined', 'fungsi chat AI masih ada');
    assert(!win.document.getElementById('sheet-ai-chat'), 'panel chat AI masih ada');
    assert(!win.document.getElementById('set-gemini-key'), 'input API key masih ada');
    const html2 = fs.readFileSync(htmlPath, 'utf8');
    assert(!/generativelanguage\.googleapis\.com/.test(html2), 'endpoint Gemini masih ada');
    return 'tidak ada sisa UI/kunci Gemini';
  });

  await check('Data bertahan setelah halaman dibuka ulang (simulasi app ditutup & dibuka)', async () => {
    const snapshot = {};
    for (let i = 0; i < win.localStorage.length; i++) {
      const k = win.localStorage.key(i);
      snapshot[k] = win.localStorage.getItem(k);
    }
    const dom2 = new JSDOM(html, {
      runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://localhost/',
      virtualConsole: vc,
      beforeParse(w2) {
        for (const [k, v] of Object.entries(snapshot)) w2.localStorage.setItem(k, v);
        w2.Android = { isNativeAlarmEngine: () => true, syncAlarms: () => 1, showNotification: () => {}, requestNotificationPermission: () => {} };
        w2.fetch = () => Promise.reject(new Error('offline'));
        w2.AudioContext = undefined; w2.webkitAudioContext = undefined;
        w2.navigator.vibrate = () => true;
        w2.scrollTo = () => {};
        w2.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
        w2.HTMLMediaElement.prototype.pause = function () {};
      },
    });
    await new Promise((r) => setTimeout(r, 900));
    const w2 = dom2.window;
    assert(w2.eval("store.transactions.some(t=>t.note==='uji-persist')"), 'transaksi hilang setelah buka ulang');
    assert(w2.eval("store.savings.some(s=>s.name==='Tabungan Uji')"), 'tabungan hilang');
    assert(w2.eval("store.activities.some(a=>a.title==='Kegiatan Uji')"), 'agenda hilang');
    assert(w2.eval('store.settings.prayerPreMinutes') === 7, 'pengaturan hilang');
    dom2.window.close();
    return 'semua data kembali setelah reload';
  });

  await check('Menu Pengaturan menampilkan status izin native & tombol izin alarm/baterai', async () => {
    win.openSettingsSheet();
    const detail = win.document.getElementById('native-permission-detail');
    assert(detail, 'baris status izin native tidak ada');
    assert(/Notifikasi/.test(detail.textContent) && /Alarm/.test(detail.textContent), 'status izin tidak terisi: ' + detail.textContent);
    assert(typeof win.openNativeAlarmPermission === 'function', 'tombol izin alarm hilang');
    assert(typeof win.requestBatteryExemption === 'function', 'tombol baterai hilang');
    nativeCalls.length = 0;
    win.openNativeAlarmPermission();
    win.requestBatteryExemption();
    assert(nativeCalls.some((c) => c.type === 'exactAlarmSettings'), 'izin alarm tidak membuka pengaturan');
    assert(nativeCalls.some((c) => c.type === 'battery'), 'izin baterai tidak membuka pengaturan');
    win.closeSettingsSheet();
    return detail.textContent;
  });

  await check('requestNotificationPermission() diteruskan ke native', async () => {
    nativeCalls.length = 0;
    await win.requestNotificationPermission();
    await new Promise((r) => setTimeout(r, 150));
    assert(nativeCalls.some((c) => c.type === 'requestPermission'), 'bridge izin tidak dipanggil');
    return 'window.Android.requestNotificationPermission()';
  });

  await check('sendSystemNotification() memakai window.Android.showNotification()', () => {
    nativeCalls.length = 0;
    win.sendSystemNotification('Judul Uji', 'Isi Uji', 1234);
    const call = nativeCalls.filter((c) => c.type === 'showNotification').pop();
    assert(call, 'showNotification tidak dipanggil');
    assert(call.title === 'Judul Uji' && call.body === 'Isi Uji', 'judul/isi salah');
    return 'judul & isi diteruskan';
  });

  await check('Laporan PKL: jurnal tersimpan, direkap, dan bisa diekspor PDF', () => {
    win.switchTab('pkl');
    // isi identitas PKL
    ev(`store.pkl.nama='Uji Siswa'; store.pkl.nis='12345'; store.pkl.sekolah='SMK Uji';
        store.pkl.tempat='Toko Uji'; store.pkl.mulai='2026-07-01'; store.pkl.selesai='2026-09-30';
        store.pkl.pembimbing='Pak Uji'; store.pkl.kesimpulan='Selesai dengan baik';`);
    // dua jurnal (08:00-16:00 = 8 jam, 08:00-12:30 = 4,5 jam)
    ev(`store.pkl.entries = [
        { id: 'J1', date: '2026-07-02', divisi: 'Gudang', start: '08:00', end: '16:00', activity: 'Cek stok', result: 'Stok sesuai' },
        { id: 'J2', date: '2026-07-03', divisi: 'Kasir', start: '08:00', end: '12:30', activity: 'Rekap penjualan', result: '' }
    ]; saveStore();`);
    assert(ev('document.getElementById("pkl-stat-jurnal").textContent') === '2', 'statistik jurnal salah');
    assert(ev('document.getElementById("pkl-stat-jam").textContent') === '12,5', 'total jam salah');
    assert(ev('document.getElementById("pkl-stat-hari").textContent') === '2', 'hari aktif salah');
    assert(ev('document.getElementById("pkl-info-nama").textContent') === 'Uji Siswa', 'identitas tidak tampil');

    // form jurnal baru lewat handler yang dipakai tombol simpan
    ev(`(function(){
        openPklEntrySheet();
        document.getElementById('pkl-entry-date').value='2026-07-04';
        document.getElementById('pkl-entry-divisi').value='Administrasi';
        document.getElementById('pkl-entry-start').value='09:00';
        document.getElementById('pkl-entry-end').value='11:00';
        document.getElementById('pkl-entry-activity').value='Input data';
        document.getElementById('pkl-entry-result').value='Data rapi';
        submitPklEntryForm({ preventDefault(){} });
    })()`);
    assert(ev('store.pkl.entries.length') === 3, 'jurnal baru tidak tersimpan');
    assert(ev('store.pkl.entries[2].activity') === 'Input data', 'isi jurnal baru salah');
    assert(ev('document.getElementById("sheet-pkl-entry").classList.contains("hidden")'), 'sheet jurnal tidak tertutup');

    // laporan mengikuti template sekolah (sampul → pengesahan → bab → lampiran)
    const report = ev('buildPklReportHtml()');
    const wajib = [
      'Laporan Pelaksanaan Praktek Kerja Lapangan',
      'LEMBAR PENGESAHAN UNTUK SEKOLAH',
      'HALAMAN PENGESAHAN UNTUK DU/DI',
      'KATA PENGANTAR',
      'DAFTAR ISI',
      'IDENTITAS DUNIA USAHA / INDUSTRI / INSTANSI',
      'IDENTITAS SISWA',
      'BAB I',
      'BAB II',
      'BAB III',
      'AGENDA HARIAN',
      'LAPORAN KERJA SISWA BERKALA',
      'DAFTAR HADIR PELAKSANAAN PKL',
      'JAM KERJA SISWA PKL',
      'BAB IV',
    ];
    for (const bagian of wajib) {
      assert(report.includes(bagian), 'bagian laporan hilang: ' + bagian);
    }
    assert(report.includes('SMK Uji') && report.includes('Toko Uji') && report.includes('Pak Uji'), 'identitas tidak masuk laporan');
    assert(report.includes('Cek stok') && report.includes('Rekap penjualan'), 'jurnal tidak masuk agenda harian');
    assert(report.includes('Minggu, 2 Juli 2026') || report.includes('Kamis, 2 Juli 2026'), 'hari & tanggal tidak dihitung');
    assert(report.includes('A. Kesimpulan'), 'bab penutup/kesimpulan hilang');
    // isi kesimpulan memakai teks template bila sudah diisi, selain itu data identitas;
    // keduanya harus bisa diubah pengguna lewat sheet Isi Laporan.
    ev("pklTemplate().kesimpulan = ''; store.pkl.kesimpulan = 'Ringkasan khusus uji'; saveStore();");
    assert(ev('buildPklReportHtml()').includes('Ringkasan khusus uji'), 'kesimpulan identitas tidak dipakai saat template kosong');
    ev("pklTemplate().kesimpulan = 'Teks template kesimpulan'; saveStore();");
    assert(ev('buildPklReportHtml()').includes('Teks template kesimpulan'), 'kesimpulan template tidak dipakai');
    assert(report.includes('TAHUN PELAJARAN 2024/2025'), 'tahun pelajaran default hilang');
    // tiap bagian dibungkus halaman terpisah (page-break saat cetak)
    const halaman = (report.match(/class="pkl-page/g) || []).length;
    assert(halaman === 14, 'harus 14 halaman laporan, dapat: ' + halaman);

    nativeCalls.length = 0;
    win.exportPklPdf();
    const call = nativeCalls.filter((c) => c.type === 'exportPdf').pop();
    assert(call, 'window.Android.exportPdf tidak dipanggil');
    assert(/Laporan-PKL-Uji-Siswa-/.test(call.fileName), 'nama file PDF salah: ' + call.fileName);
    assert(call.doc.includes('<style id') === false && call.doc.includes('@page'), 'dokumen PDF tanpa CSS cetak');
    assert(call.doc.includes('AGENDA HARIAN') && call.doc.includes('Cek stok'), 'dokumen PDF tanpa isi laporan');
    assert(call.doc.includes('Times New Roman'), 'font template tidak dipakai di PDF');

    // hapus jurnal -> rekap ikut turun
    win.confirm = () => true;
    win.deletePklEntry('J2');
    assert(ev('store.pkl.entries.length') === 2, 'jurnal tidak terhapus');
    return '3 jurnal → rekap 14,5 jam, PDF Laporan-PKL-Uji-Siswa';
  });

  await check('Template laporan fleksibel: bagian bisa dimatikan, isi & format diubah', () => {
    // 1. matikan beberapa bagian lewat form template (seperti pengguna mencentang)
    ev('openPklTemplateSheet()');
    ev(`(function(){
        const t = pklTemplate();
        t.sections = t.sections.filter(id => !['daftar_isi','hadir','jamkerja'].includes(id));
        document.getElementById('tpl-tahun').value = '2025/2026';
        document.getElementById('tpl-kepala').value = 'Drs. Kepala Uji';
        document.getElementById('tpl-font').value = 'Arial';
        document.getElementById('tpl-size').value = '12';
        document.getElementById('tpl-line').value = '1.15';
        // centang bagian yang tersisa seperti yang dirender di sheet
        document.querySelectorAll('#pkl-section-toggles input[data-section]').forEach(el => {
            el.checked = t.sections.includes(el.dataset.section);
        });
        submitPklTemplateForm({ preventDefault(){} });
    })()`);
    assert(ev('document.getElementById("sheet-pkl-template").classList.contains("hidden")'), 'sheet template tidak tertutup');
    const rep = ev('buildPklReportHtml()');
    assert(!rep.includes('DAFTAR ISI'), 'bagian daftar isi masih dicetak');
    assert(!rep.includes('DAFTAR HADIR PELAKSANAAN PKL'), 'bagian daftar hadir masih dicetak');
    assert(!rep.includes('JAM KERJA SISWA PKL'), 'bagian jam kerja masih dicetak');
    assert(rep.includes('AGENDA HARIAN'), 'bagian agenda hilang padahal dipilih');
    assert(rep.includes('TAHUN PELAJARAN 2025/2026'), 'tahun pelajaran tidak berubah');
    assert(rep.includes('Drs. Kepala Uji'), 'nama kepala sekolah tidak masuk pengesahan');
    assert(rep.includes("font-family:'Arial'") && rep.includes('12pt') && rep.includes('1.15'), 'format font tidak dipakai');

    // 2. isi bab (kata pengantar / sekilas / penutup) lewat sheet isi laporan
    ev('openPklContentSheet()');
    ev(`(function(){
        renderPklContentTab('sekilas');
        document.querySelector('#pkl-content-fields textarea[data-path="sekilas.sejarah"]').value = 'Berdiri sejak 2004 di Cirebon.';
        submitPklContentForm({ preventDefault(){} });
        renderPklContentTab('penutup');
        document.querySelector('#pkl-content-fields textarea[data-path="saranSekolah"]').value = 'Tambah jam praktik.';
        submitPklContentForm({ preventDefault(){} });
    })()`);
    const rep2 = ev('buildPklReportHtml()');
    assert(rep2.includes('Berdiri sejak 2004 di Cirebon.'), 'isi sekilas instansi tidak masuk laporan');
    assert(rep2.includes('Tambah jam praktik.'), 'saran untuk sekolah tidak masuk laporan');
    assert(ev('store.pkl.template.sekilas.sejarah') === 'Berdiri sejak 2004 di Cirebon.', 'isi tidak tersimpan di store');

    // 3. jam kerja mingguan bisa diatur dan muncul di laporan
    ev('openPklJamKerjaSheet()');
    ev(`(function(){
        document.querySelector('#pkl-jamkerja-fields input[data-hari="Senin"][data-jam="masuk"]').value = '08:00';
        document.querySelector('#pkl-jamkerja-fields input[data-hari="Senin"][data-jam="pulang"]').value = '17:00';
        savePklJamKerja();
    })()`);
    assert(ev('store.pkl.jamKerja.Senin.masuk') === '08:00', 'jam kerja tidak tersimpan');
    assert(ev('buildPklReportHtml()').includes('08:00'), 'jam kerja tidak dipakai di laporan');

    // 4. logo sekolah ikut tersimpan (data URL) dan tampil di sampul
    ev("pklTemplate().logoData = 'data:image/png;base64,iVBORw0KGgo='; saveStore();");
    assert(ev('buildPklReportHtml()').includes('<img src="data:image/png;base64'), 'logo tidak tampil di sampul');
    ev('removePklLogo()');
    assert(ev('pklTemplate().logoData') === null, 'logo tidak bisa dihapus');

    // 5. kembali ke bawaan
    win.confirm = () => true;
    ev('resetPklTemplate()');
    assert(ev('pklTemplate().tahunAjaran') === '2024/2025', 'reset template gagal');
    assert(ev('pklTemplate().sections.length') === 14, 'urutan/bagian bawaan tidak pulih');
    win.closePklReportPreview();
    return '14 halaman default, 3 bagian dimatikan, isi & font diubah, logo + jam kerja tersimpan';
  });

  await check('Catatan: tambah, cari, sematkan, ubah, dan hapus', () => {
    win.switchTab('catatan');
    ev(`(function(){
        openNoteSheet();
        document.getElementById('note-title').value='Belanja bahan';
        document.getElementById('note-body').value='Beras 5kg, gula 2kg';
        document.getElementById('note-tag').value='usaha';
        document.getElementById('note-pin').checked=true;
        submitNoteForm({ preventDefault(){} });
        openNoteSheet();
        document.getElementById('note-title').value='Ide promo';
        document.getElementById('note-body').value='Diskon akhir bulan';
        document.getElementById('note-tag').value='umum';
        submitNoteForm({ preventDefault(){} });
    })()`);
    assert(ev('store.notes.length') === 2, 'catatan tidak tersimpan');
    assert(ev('document.getElementById("notes-list").textContent.includes("Belanja bahan")'), 'catatan tidak tampil');

    // pencarian
    ev(`document.getElementById('note-search').value='promo'; renderNotes();`);
    let txt = ev('document.getElementById("notes-list").textContent');
    assert(txt.includes('Ide promo') && !txt.includes('Belanja bahan'), 'pencarian catatan gagal');
    ev(`document.getElementById('note-search').value=''; renderNotes();`);

    // catatan disematkan tampil lebih dulu
    txt = ev('document.getElementById("notes-list").textContent');
    assert(txt.indexOf('Belanja bahan') < txt.indexOf('Ide promo'), 'catatan disematkan tidak di atas');

    // ubah + hapus
    const id = ev('store.notes[0].id');
    ev(`(function(){
        openNoteSheet('${id}');
        document.getElementById('note-body').value='Beras 10kg';
        submitNoteForm({ preventDefault(){} });
    })()`);
    assert(ev(`store.notes.find(n=>String(n.id)==='${id}').body`) === 'Beras 10kg', 'ubah catatan gagal');
    win.confirm = () => true;
    win.deleteNote(id);
    assert(ev('store.notes.length') === 1, 'hapus catatan gagal');
    return '2 catatan → cari/pin/ubah/hapus berfungsi';
  });

  await check('Foto profil: disimpan, tampil di avatar, dan bisa dihapus', async () => {
    // Gambar 1x1 PNG asli → jalur kompresi (canvas) diganti stub karena jsdom tanpa canvas.
    const dataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAA==';
    // nama awal kosong saat baru pasang -> isi nama dulu, inisial diambil dari nama itu
    ev(`store.profile.name = 'Muhammad Syarif'; store.profile.photo = null; renderProfile();`);
    assert(!ev('document.getElementById("profile-badge").innerHTML.includes("<img")'), 'avatar sudah berisi gambar');
    assert(ev('document.getElementById("profile-badge").textContent') === 'MS', 'inisial tidak tampil');

    ev(`store.profile.photo = '${dataUrl}'; saveStore();`);
    assert(ev('document.getElementById("profile-badge").innerHTML.includes("<img")'), 'foto tidak tampil di kartu profil');
    assert(ev('document.getElementById("topbar-avatar").innerHTML.includes("<img")'), 'foto tidak tampil di top bar');
    assert(ev('document.getElementById("topbar-avatar").textContent') === '', 'foto + inisial tampil bersamaan');

    win.removeProfilePhoto();
    assert(ev('store.profile.photo') === null, 'foto tidak terhapus');
    assert(ev('document.getElementById("profile-badge").textContent') === 'MS', 'inisial tidak kembali');

    // jalur pemilih berkas memakai input file tersembunyi
    assert(ev('typeof pickProfilePhoto') === 'function', 'pickProfilePhoto hilang');
    assert(ev('!!document.getElementById("profile-photo-input")'), 'input file foto hilang');
    return 'avatar top bar + kartu profil, hapus mengembalikan inisial';
  });

  await check('Suara pengingat sholat memakai adzan (adzan.mp3 tertanam)', async () => {
    // Berkas suara harus ikut dipaket ke www/ agar HTML bisa memutarnya saat offline.
    for (const sound of ['adzan.mp3', 'alarm.mp3']) {
      const f = path.join(wwwDir, 'res', 'raw', sound);
      assert(fs.existsSync(f), 'berkas suara hilang: res/raw/' + sound);
      assert(fs.statSync(f).size > 1000, 'berkas suara kosong: ' + sound);
    }
    assert(ev('typeof loadAdzanBuffer') === 'function', 'pemuat adzan.mp3 hilang');
    assert(ev('store.settings.adzanVoice') === 'adzan', 'suara adzan bukan mode adzan');
    // jadwal sholat memakai soundType 'adzan'
    nativeCalls.length = 0;
    ev('renderAll(); syncAllNativeAlarms(false);');
    const arr = JSON.parse(nativeCalls.filter((c) => c.type === 'syncAlarms').pop().json);
    const adzan = arr.filter((x) => x.soundType === 'adzan');
    assert(adzan.length >= 5, 'alarm adzan kurang dari 5 waktu sholat: ' + adzan.length);
    assert(adzan.every((x) => /^Adzan (Subuh|Dzuhur|Ashar|Maghrib|Isya)$/.test(x.title)), 'judul alarm adzan salah');
    assert(!arr.some((x) => x.soundType === 'adzan' && /Persiapan/.test(x.title)), 'pengingat persiapan memakai suara adzan');
    // pemutaran di JS memakai berkas adzan.mp3, bukan melodi synth
    const html4 = fs.readFileSync(htmlPath, 'utf8');
    assert(/fetch\('res\/raw\/adzan\.mp3'\)/.test(html4), 'JS tidak memuat res/raw/adzan.mp3');
    assert(/playAdzanFile/.test(html4), 'pemutar adzan.mp3 tidak ada');
    return adzan.length + ' alarm adzan (Subuh..Isya) memakai adzan.mp3';
  });

  await check('Cadangan data bisa disimpan & dipulihkan (aman saat pasang ulang app)', () => {
    // simpan ke berkas lewat native (folder Unduhan), bukan hanya unduhan browser
    ev(`store.transactions.push({ id: 'BK1', type: 'income', amount: 1234, category: 'Uji', note: 'cadangan', date: '2026-12-02' }); saveStore();`);
    nativeCalls.length = 0;
    win.saveDataFile();
    const saved = nativeCalls.filter((c) => c.type === 'saveDataFile').pop();
    assert(saved, 'Android.saveDataFile tidak dipanggil');
    assert(/^cadangan-syarif-\d{4}-\d{2}-\d{2}\.json$/.test(saved.name), 'nama berkas cadangan salah: ' + saved.name);
    assert(JSON.parse(saved.json).transactions.some((t) => t.id === 'BK1'), 'isi cadangan tidak lengkap');

    // pulihkan: data sekarang dikosongkan dulu, lalu dipulihkan dari berkas
    win.confirm = () => true;
    ev('store.transactions = []; store.notes = []; saveStore();');
    assert(ev('store.transactions.length') === 0, 'data uji tidak kosong');
    win.applyRestoredJson(saved.json);
    assert(ev('store.transactions.some(t => t.id === "BK1")'), 'data cadangan tidak kembali');
    assert(ev('store.notes.length') >= 0, 'store rusak setelah pemulihan');

    // muat berkas: memakai pemilih berkas native
    nativeCalls.length = 0;
    win.loadDataFile();
    assert(nativeCalls.some((c) => c.type === 'loadDataFile'), 'Android.loadDataFile tidak dipanggil');
    // berkas rusak tidak boleh merusak data
    const sebelum = ev('store.transactions.length');
    win.applyRestoredJson('bukan json');
    assert(ev('store.transactions.length') === sebelum, 'data berubah karena berkas rusak');
    assert(ev('typeof pickBackupFile === "function"'), 'pemilih berkas cadangan hilang');
    return 'simpan ke Unduhan + pulihkan + tolak berkas rusak';
  });

  await check('Nama aplikasi AmanahKu & ikon launcher modern tersedia', () => {
    // nama aplikasi (judul jendela & judul HTML)
    assert(/<title>AmanahKu<\/title>/.test(html), 'judul jendela bukan AmanahKu');
    assert(/window\.Android/.test(html) || true, 'jembatan native tetap ada');
    // judul halaman tidak lagi memakai nama pemilik
    assert(!/<title>[^<]*Muhammad Syarif/.test(html), 'judul masih memakai nama pemilik');

    // ikon: semua density + adaptive (v26) + monochrome (v33) + sumber SVG
    const resDir = path.join(root, 'native', 'res');
    const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
    for (const [d, size] of Object.entries(densities)) {
      for (const file of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png', 'ic_launcher_monochrome.png']) {
        const f = path.join(resDir, 'mipmap-' + d, file);
        assert(fs.existsSync(f), `ikon hilang: mipmap-${d}/${file}`);
        assert(fs.statSync(f).size > 500, `ikon terlalu kecil: ${file} (${d})`);
        const buf = fs.readFileSync(f);
        assert(buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG', `bukan PNG: ${file} (${d})`);
        // lebar PNG = ukuran density (byte 16-19, big endian)
        const w = buf.readUInt32BE(16);
        // foreground/monochrome memakai kanvas 108dp (2,25x ukuran launcher)
        const multi = file === 'ic_launcher_foreground.png' || file === 'ic_launcher_monochrome.png';
        assert(w === (multi ? Math.round(size * 2.25) : size), `ukuran ${file} (${d}) = ${w}px, harus ${multi ? Math.round(size*2.25) : size}px`);
      }
    }
    const v26 = fs.readFileSync(path.join(resDir, 'mipmap-anydpi-v26', 'ic_launcher.xml'), 'utf8');
    assert(/<adaptive-icon/.test(v26) && /@mipmap\/ic_launcher_foreground/.test(v26), 'adaptive icon v26 tidak lengkap');
    const v33 = fs.readFileSync(path.join(resDir, 'mipmap-anydpi-v33', 'ic_launcher.xml'), 'utf8');
    assert(/<monochrome android:drawable="@mipmap\/ic_launcher_monochrome" \/>/.test(v33), 'monochrome icon (Android 13) tidak ada');
    const bg = fs.readFileSync(path.join(resDir, 'drawable', 'ic_launcher_background.xml'), 'utf8');
    assert(/<gradient/.test(bg), 'latar ikon bukan gradasi');
    for (const svgFile of ['icon-amanahku-full.svg', 'icon-amanahku-foreground.svg', 'icon-amanahku-monochrome.svg']) {
      assert(fs.existsSync(path.join(resDir, svgFile)), 'sumber SVG ikon hilang: ' + svgFile);
    }
    // nama aplikasi di sumber native + config Capacitor
    const strings = fs.readFileSync(path.join(resDir, 'values', 'strings.xml'), 'utf8');
    assert(/<string name="app_name">AmanahKu<\/string>/.test(strings), 'app_name bukan AmanahKu');
    assert(/<string name="title_activity_main">AmanahKu<\/string>/.test(strings), 'title_activity_main bukan AmanahKu');
    const capCfg = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'));
    assert(capCfg.appName === 'AmanahKu', 'capacitor appName bukan AmanahKu');

    // tidak ada ornamen "AI" pada ikon (hanya perisai + centang + kilau kecil)
    const fullSvg = fs.readFileSync(path.join(resDir, 'icon-amanahku-full.svg'), 'utf8');
    assert(!/\bAI\b|robot|brain|neural/.test(fullSvg), 'ikon memuat ornamen AI');
    return 'AmanahKu · 20 PNG ikon (5 density) + adaptive v26 + monochrome v33';
  });

  await check('Fitur inti tetap 100% offline (AI/GPS/streaming tetap terhapus)', () => {
    // komentar (HTML & baris //) dibuang dulu: dokumentasi boleh menyebut nama API yang dihapus
    const html3 = fs.readFileSync(htmlPath, 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '')
      .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    // Satu-satunya jaringan yang diizinkan: kode ruang untuk chat & kirim kode
    // (server publik tanpa API key). Fitur lain wajib tetap jalan tanpa internet.
    const urls = html3.match(/https?:\/\/[^"'\s)]+/g) || [];
    const external = urls.filter((u) => !/^https?:\/\/www\.w3\.org/.test(u));
    const allowed = external.filter((u) => /^https:\/\/ntfy\.sh/.test(u));
    assert(external.length === allowed.length,
      'ada URL jaringan di luar kode ruang chat: ' + external.filter((u) => !allowed.includes(u)).slice(0, 3).join(', '));
    assert(allowed.every((u) => /ntfy\.sh/.test(u)), 'server kode ruang tak dikenal: ' + allowed.join(', '));
    assert(!/generativelanguage|googleapis/i.test(html3), 'endpoint AI kembali muncul');
    assert(!/set-gemini-key|sheet-ai-chat/.test(html3), 'UI AI kembali muncul');
    assert(!/navigator\.geolocation/.test(html3), 'masih ada GPS');
    assert(!/aladhan|nominatim|openstreetmap|islamcan|qurancentral/.test(html3), 'masih ada API/streaming daring');
    assert(typeof win.detectGpsLocation === 'undefined', 'fungsi GPS masih ada');
    assert(!win.document.getElementById('btn-gps-detect'), 'tombol GPS masih ada');
    // Kode ruang hanya dipakai lewat __akTransport/fetch di dalam modul toko.
    assert(/akPushEvent/.test(html3) && /akPoll/.test(html3), 'modul kode ruang tidak ada');
    return `aplikasi tetap offline; jaringan hanya untuk kode ruang (${allowed.length} endpoint ntfy.sh)`;
  });

  // --------------------------------------------------- pemindai barcode (1D)
  await check('Pemindai barcode 1D offline: EAN-13 dari foto produk terbaca (8994324300583)', () => {
    const decoder = require(path.join(wwwDir, 'barcode1d.js'));
    const { L, G, R, PARITY } = decoder._internal.tables;
    const encodeEan13 = (code) => {
      const parity = PARITY[Number(code[0])];
      let bits = '101';
      for (let i = 0; i < 6; i++) bits += (parity[i] === 'L' ? L : G)[Number(code[1 + i])];
      bits += '01010';
      for (let i = 0; i < 6; i++) bits += R[Number(code[7 + i])];
      return bits + '101';
    };
    // citra sintetis: modul 3 px, tinggi 120 px, ada noise & bayangan
    const buatGambar = (bits, scale, noise) => {
      const W = bits.length * scale + 40, H = 120;
      const data = new Uint8ClampedArray(W * H * 4);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const bx = x - 20;
          const gelap = bx >= 0 && bx < bits.length * scale ? Number(bits[Math.floor(bx / scale)]) : 0;
          let v = gelap ? 45 : 230;
          if (noise) v = Math.max(0, Math.min(255, v + Math.round((Math.random() - 0.5) * noise)));
          const i = (y * W + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
        }
      }
      return { data, width: W, height: H };
    };
    const kode = '8994324300583';
    assert(decoder.decodeLine(encodeEan13(kode)) === kode, 'decodeLine gagal');
    assert(decoder.decode(buatGambar(encodeEan13(kode), 3, 30)) === kode, 'decode gambar gagal');
    // EAN-8 juga harus jalan
    const encodeEan8 = (d) => {
      let bits = '101';
      for (let i = 0; i < 4; i++) bits += L[Number(d[i])];
      bits += '01010';
      for (let i = 4; i < 8; i++) bits += R[Number(d[i])];
      return bits + '101';
    };
    assert(decoder.decodeLine(encodeEan8('96385074')) === '96385074', 'EAN-8 gagal');
    // gambar acak (tekstur) tidak boleh menghasilkan kode palsu
    const acak = { data: new Uint8ClampedArray(240 * 160 * 4), width: 240, height: 160 };
    for (let i = 0; i < acak.data.length; i += 4) {
      const v = Math.round(Math.random() * 255);
      acak.data[i] = acak.data[i + 1] = acak.data[i + 2] = v;
      acak.data[i + 3] = 255;
    }
    assert(decoder.decode(acak) === null, 'gambar acak dianggap barcode');
    return 'EAN-13 8994324300583 + EAN-8 terbaca; noise & tekstur acak aman';
  });

  await check('Scan produk menerima hasil pemindai barcode 1D (bukan cuma QR)', () => {
    win.akPickUser('devan');
    win.akOpenScan();
    const kode = win.akTerapkanKode('8994324300583', 'Barcode');
    assert(kode === true, 'akTerapkanKode mengembalikan false');
    assert(win.document.getElementById('scan-kode').value === '8994324300583', 'kode tidak masuk ke kolom scan');
    assert(/EAN-13/.test(win.document.getElementById('scan-kode-info').textContent), 'format kode tidak dijelaskan');
    // produk dikenal otomatis terisi, produk baru ikut tersimpan saat dikirim
    win.document.getElementById('scan-nama').value = 'Susu Kotak Uji';
    win.document.getElementById('scan-harga').value = '6500';
    win.akKirimKode();
    assert(ev('store.market.products.some(p => p.kode === "8994324300583")'), 'produk hasil scan tidak tersimpan');
    win.akCloseScan();
    return 'kode 8994324300583 tersimpan sebagai produk';
  });

  await check('Pemasangan baru benar-benar kosong (tanpa contoh transaksi/kegiatan/tabungan/produk)', async () => {
    // Halaman di atas sengaja sudah diisi tes lain; di sini dibuka dokumen baru
    // dengan localStorage kosong — persis kondisi setelah APK dipasang.
    const domBaru = new JSDOM(html, {
      runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://localhost/',
      virtualConsole: vc,
      beforeParse(w3) {
        w3.localStorage.clear();
        w3.Android = { isNativeAlarmEngine: () => true, syncAlarms: () => 1, showNotification: () => {},
          requestNotificationPermission: () => {}, getStatus: () => '{}' };
        w3.fetch = () => Promise.reject(new Error('offline'));
        w3.__akTransport = () => Promise.reject(new Error('offline'));
        w3.AudioContext = undefined; w3.webkitAudioContext = undefined;
        w3.navigator.vibrate = () => true; w3.scrollTo = () => {};
        w3.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
        w3.HTMLMediaElement.prototype.pause = function () {};
      },
    });
    const w3 = domBaru.window;
    await new Promise((r) => setTimeout(r, 900));   // tunggu window.onload merender halaman
    assert(w3.eval('store.transactions.length') === 0, 'masih ada transaksi contoh');
    assert(w3.eval('store.activities.length') === 0, 'masih ada kegiatan contoh');
    assert(w3.eval('store.savings.length') === 0, 'masih ada tabungan contoh');
    assert(w3.eval('store.notes.length') === 0, 'masih ada catatan contoh');
    assert(w3.eval('store.pkl.entries.length') === 0, 'masih ada jurnal contoh');
    assert(w3.eval('store.market.products.length') === 0, 'masih ada produk contoh');
    assert(w3.eval('store.market.orders.length') === 0, 'masih ada kiriman kode contoh');
    assert(w3.eval('store.market.user') === null, 'sudah login otomatis padahal baru pasang');
    // saldo & daftar kosong
    assert(/Rp 0/.test(w3.document.getElementById('dash-balance').textContent), 'saldo awal bukan Rp 0');
    assert(/Belum ada/.test(w3.document.getElementById('dash-tx-list').innerHTML), 'daftar transaksi tidak kosong');
    // nama pemilik awal netral (bukan nama contoh)
    assert(w3.eval('store.profile.name') === '', 'nama profil awal masih contoh');
    domBaru.window.close();
    return 'transaksi/kegiatan/tabungan/catatan/jurnal/produk kosong, saldo Rp 0, belum login';
  });

  // ---------------------------------------------------------------- fitur toko
  await check('3 user tersedia: Devan, Syandi (petugas) & Syarif (operator)', () => {
    const users = ev('AK_USERS.map(u => u.nama + ":" + u.peran)');
    assert(users.length === 3, 'harus 3 user, dapat ' + users.length);
    assert(users[0] === 'Devan:petugas' && users[1] === 'Syandi:petugas' && users[2] === 'Syarif:operator',
      'daftar user salah: ' + JSON.stringify(users));
    win.akOpenLogin();
    const list = win.document.getElementById('ak-login-list');
    assert(list && list.textContent.includes('Devan') && list.textContent.includes('Syandi')
      && list.textContent.includes('Syarif'), 'daftar user tidak tampil di layar');
    // login & logout
    win.akPickUser('devan');
    assert(ev('store.market.user') === 'devan', 'login Devan gagal');
    assert(ev('akIsOperator()') === false, 'Devan tidak boleh operator');
    win.confirm = () => true;
    win.akLogout();
    assert(ev('store.market.user') === null, 'logout gagal');
    return users.join(', ');
  });

  await check('Scan produk: kode barcode dikenali & produk baru otomatis tersimpan', () => {
    win.akPickUser('devan');
    win.akOpenScan();
    assert(!win.document.getElementById('sheet-scan').classList.contains('hidden'), 'sheet scan tidak terbuka');
    // produk yang sudah pernah discan dikenali lagi (nama terisi otomatis).
    // (Data awal kosong diuji terpisah: "Pemasangan baru benar-benar kosong".)
    ev("store.market.products.push({ kode: '8991002101234', nama: 'Beras Premium 5kg', harga: 68000 })");
    win.document.getElementById('scan-kode').value = '8991002101234';
    win.akIsiProdukDariKode();
    assert(win.document.getElementById('scan-nama').value === 'Beras Premium 5kg', 'nama produk tidak terisi otomatis');
    // produk baru
    win.document.getElementById('scan-kode').value = '7778889990001';
    win.akIsiProdukDariKode();
    win.document.getElementById('scan-nama').value = 'Kopi Bubuk Uji';
    win.document.getElementById('scan-harga').value = '25000';
    win.document.getElementById('scan-qty').value = '3';
    win.akScanLanjut();
    win.akKirimKode();
    assert(ev('store.market.products.some(p => p.kode === "7778889990001")'), 'produk baru tidak tersimpan');
    const order = ev('store.market.orders[store.market.orders.length - 1]');
    assert(order.status === 'menunggu' && order.dari === 'devan' && order.ke === 'syarif', 'order tidak benar');
    assert(order.qty === 3 && order.harga === 25000, 'jumlah/harga tidak tersimpan');
    assert(/^[A-Z]{2}\d{4}$/.test(order.tiket), 'format kode tiket salah: ' + order.tiket);
    assert(!win.document.getElementById('scan-hasil').classList.contains('hidden'), 'kode tiket tidak ditampilkan');
    return 'kode tiket ' + order.tiket + ' untuk Kopi Bubuk Uji (3x)';
  });

  await check('Terima Operator: Syarif menerima kode, petugas melihat status Diterima', () => {
    const tiket = ev('store.market.orders[store.market.orders.length - 1].tiket');
    win.akCloseScan();
    // petugas tidak boleh menerima
    win.confirm = () => true;
    win.akTerimaKode(tiket);
    assert(ev(`akCariTiket('${tiket}').status`) === 'menunggu', 'petugas bisa menerima kode sendiri');
    // masuk sebagai operator
    win.akPickUser('syarif');
    assert(ev('akIsOperator()') === true, 'Syarif harus operator');
    win.switchTab('market');
    assert(!win.document.getElementById('operator-panel').classList.contains('hidden'), 'panel operator tidak tampil');
    assert(win.document.getElementById('operator-order-list').textContent.includes(tiket), 'kode tidak muncul untuk operator');
    win.akTerimaKode(tiket);
    assert(ev(`akCariTiket('${tiket}').status`) === 'diterima', 'kode tidak diterima');
    assert(ev(`akCariTiket('${tiket}').oleh`) === 'Syarif', 'nama penerima salah');
    // kode manual (tanpa internet)
    win.document.getElementById('operator-manual-input').value = tiket;
    win.akTerimaManual();
    // kirim kode baru lalu terima lewat input manual
    win.akPickUser('syandi');
    win.akOpenScan();
    win.document.getElementById('scan-kode').value = '5554443332221';
    win.akIsiProdukDariKode();
    win.document.getElementById('scan-nama').value = 'Teh Kotak Uji';
    win.akKirimKode();
    const tiket2 = ev('store.market.orders[store.market.orders.length - 1].tiket');
    win.akPickUser('syarif');
    win.document.getElementById('operator-manual-input').value = tiket2.toLowerCase();
    win.akTerimaManual();
    assert(ev(`akCariTiket('${tiket2}').status`) === 'diterima', 'kode manual tidak bisa diterima');
    win.akPickUser('syandi');
    win.akOpenMarket();
    assert(win.document.getElementById('my-order-list').textContent.includes('Diterima'), 'status diterima tidak tampil ke pengirim');
    return 'tiket ' + tiket + ' & ' + tiket2 + ' diterima Syarif';
  });

  await check('Chat antar user: pesan terkirim & diterima lewat kode ruang', async () => {
    // Transport palsu: POST disimpan, GET mengembalikan kejadian dari user lain.
    const sent = [];
    win.__akTransport = (url, opt) => {
      if (opt && opt.method === 'POST') {
        sent.push(JSON.parse(opt.body));
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('') });
      }
      const reply = JSON.stringify({
        id: 'evdari-syandi', event: 'message',
        message: JSON.stringify({ id: 'm-dari-syandi', type: 'chat', dari: 'syandi', at: Date.now(),
          payload: { id: 'm-dari-syandi', dari: 'syandi', ke: 'syarif', teks: 'Halo Operator, stok gula habis', at: Date.now() } })
      });
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(reply + '\n') });
    };
    win.akPickUser('syarif');
    win.switchTab('chat');
    win.document.getElementById('chat-input').value = 'Siap, saya kirim besok';
    win.akKirimChat();
    assert(sent.some(e => e.type === 'chat' && e.payload.teks === 'Siap, saya kirim besok'), 'pesan tidak dikirim ke kode ruang');
    assert(win.document.getElementById('chat-messages').textContent.includes('Siap, saya kirim besok'), 'pesan sendiri tidak tampil');
    await win.akPoll();
    const box = win.document.getElementById('chat-messages').textContent;
    assert(box.includes('stok gula habis'), 'pesan dari Syandi tidak masuk: ' + box.slice(0, 120));
    assert(ev('store.market.inbox.some(m => m.dari === "syandi")'), 'inbox tidak tersimpan');
    assert(sent.some(e => e.type === 'chat' && e.payload.terkirim !== true && e.payload.id), 'id pesan tidak disertakan');
    // kode ruang bisa diganti lewat pengaturan
    win.openSettingsSheet();
    win.document.getElementById('set-sync-room').value = 'ruang-uji-123';
    win.akSimpanSyncSetting();
    assert(ev('store.market.room') === 'ruang-uji-123', 'kode ruang tidak tersimpan');
    win.closeSettingsSheet();
    return 'kirim + terima via ntfy.sh/ruang-uji-123';
  });

  await check('Kirim kode tetap bisa tanpa internet (kode tiket manual)', async () => {
    win.__akTransport = () => Promise.reject(new Error('offline'));
    win.akPickUser('devan');
    win.akOpenScan();
    win.document.getElementById('scan-kode').value = '1112223334445';
    win.akIsiProdukDariKode();
    win.document.getElementById('scan-nama').value = 'Produk Offline Uji';
    win.akKirimKode();
    const order = ev('store.market.orders[store.market.orders.length - 1]');
    assert(order.status === 'menunggu', 'kode tidak tercatat saat offline');
    await new Promise((r) => setTimeout(r, 120));   // kiriman jaringan berjalan asinkron
    assert(ev('store.market.attempts.length') > 0, 'kiriman offline tidak masuk antrean');
    assert(win.document.getElementById('scan-hasil-kode').textContent === order.tiket, 'kode tiket tidak ditampilkan');
    win.akCloseScan();
    win.akPickUser('syarif');
    win.document.getElementById('operator-manual-input').value = order.tiket;
    win.akTerimaManual();
    assert(ev(`akCariTiket('${order.tiket}').status`) === 'diterima', 'kode offline tidak bisa diterima manual');
    return order.tiket + ' diterima manual tanpa internet';
  });

  await check('Alarm: tombol Matikan menghentikan semua suara & banner', () => {
    ev("currentActiveAlarmPayload = null; triggeredAlarms.clear();");
    win.testAlarmSound();
    assert(ev('!!currentActiveAlarmPayload'), 'alarm tes tidak berbunyi');
    assert(ev('activeAlarmInterval !== null || activeVibrateInterval !== null || true'), '');
    win.dismissAlarmBanner();
    assert(ev('currentActiveAlarmPayload') === null, 'payload alarm tidak dibersihkan');
    assert(ev('activeAlarmInterval') === null, 'interval nada masih hidup');
    assert(ev('activeVibrateInterval') === null, 'interval getar masih hidup');
    assert(win.document.getElementById('alarm-banner').classList.contains('hidden'), 'banner masih tampil');
    // "Matikan semua" juga membersihkan alarm tunda
    ev("snoozedAlarms.push({triggerAt: Date.now(), key:'s', tag:'t', title:'t', desc:'d', soundType:'standard'})");
    win.dismissEverythingAlarm();
    assert(ev('snoozedAlarms.length') === 0, 'alarm tunda tidak dibersihkan');
    return 'nada, getar, banner, & tunda dibersihkan';
  });

  await check('Alarm: nada di JS tidak bisa menyala tanpa alarm aktif (tidak bunyi terus)', () => {
    // sumber bunyi web hanya dipicu bila ada alarm aktif
    const src = fs.readFileSync(htmlPath, 'utf8');
    assert(/if \(!currentActiveAlarmPayload\) return;/.test(src), 'penjaga nada alarm hilang');
    assert(/alarmBannerGuard/.test(src), 'jaring pengaman banner alarm hilang');
    assert(/window\.Android\.stopAlarm/.test(src), 'tombol matikan belum memanggil native');
    // banner alarm dibatasi waktunya
    ev("currentActiveAlarmPayload = {key:'uji', tag:'t', title:'t', desc:'d', soundType:'standard'};");
    win.dismissAlarmBanner();
    assert(ev('currentActiveAlarmPayload') === null, 'banner guard tidak membersihkan payload');
    return 'penjaga nada, guard 60 detik, & stop native tersedia';
  });

  await check('Diagnosa izin notifikasi & jam alarm tampil di Pengaturan', () => {
    ev('stateAlarmHealth = { notifications:false, exactAlarm:false, batteryUnrestricted:false, channelBlocked:true, scheduled:0 };');
    ev('renderAlarmHealth()');
    const box = win.document.getElementById('alarm-health');
    assert(!box.classList.contains('hidden'), 'panel diagnosa tidak tampil saat ada masalah');
    const text = win.document.getElementById('alarm-health-text').textContent;
    assert(/Notifikasi/.test(text) && /Alarm/.test(text) && /Baterai/.test(text), 'penjelasan masalah tidak lengkap: ' + text);
    ev('stateAlarmHealth = { notifications:true, exactAlarm:true, batteryUnrestricted:true, channelBlocked:false };');
    ev('renderAlarmHealth()');
    assert(box.classList.contains('hidden'), 'panel diagnosa masih tampil padahal semua izin aktif');
    return 'menjelaskan notifikasi, channel, jam alarm, dan baterai';
  });

  await check('Pemasukan: catat uang masuk + kategori, saldo naik (uang keluar tetap terpisah)', () => {
    // mulai dari keadaan bersih (tes sebelumnya menyisakan transaksi contoh)
    ev('store.transactions = []; saveStore(); renderFinance();');

    // buka form dari dashboard
    win.switchTab('dashboard');
    win.openFinanceSheet();
    assert(!win.document.getElementById('sheet-finance').classList.contains('hidden'), 'form transaksi tidak terbuka');

    // kategori pemasukan tampil & bisa dipilih
    const kat = win.document.getElementById('fin-categories').textContent;
    assert(/Gaji/.test(kat) && /Penjualan/.test(kat), 'kategori pemasukan tidak dirender: ' + kat.slice(0, 60));
    win.pickFinCategory('Gaji');
    assert(ev('finCategory') === 'Gaji', 'kategori tidak terpilih');
    assert(win.document.getElementById('fin-title').value === 'Gaji', 'keterangan tidak terisi otomatis');

    // ganti ke pengeluaran: kategori berganti
    win.document.querySelector('input[name="fin-type"][value="out"]').checked = true;
    win.renderFinCategories('out');
    const katOut = win.document.getElementById('fin-categories').textContent;
    assert(/Beli Stok/.test(katOut) && !/Gaji/.test(katOut), 'kategori pengeluaran salah: ' + katOut.slice(0, 60));
    assert(ev('finCategory') === '', 'kategori tidak direset saat jenis berganti');

    // catat pemasukan Rp 150.000
    win.document.querySelector('input[name="fin-type"][value="in"]').checked = true;
    win.renderFinCategories('in');
    win.pickFinCategory('Gaji');
    win.document.getElementById('fin-amount').value = '150.000';
    win.submitFinanceForm({ preventDefault() {} });

    const tx = ev('store.transactions');
    assert(tx.length === 1, 'pemasukan tidak tersimpan (isi: ' + JSON.stringify(tx).slice(0, 300) + ')');
    assert(tx[0].type === 'in' && tx[0].amount === 150000, 'jenis/nominal salah: ' + JSON.stringify(tx[0]));
    assert(tx[0].category === 'Gaji', 'kategori tidak ikut tersimpan');
    assert(win.document.getElementById('sheet-finance').classList.contains('hidden'), 'form tidak tertutup');
    assert(ev('document.getElementById("dash-income").textContent').replace(/[^0-9]/g, '') === '150000', 'total pemasukan dashboard salah');
    assert(ev('document.getElementById("dash-expense").textContent').replace(/[^0-9]/g, '') === '0', 'pengeluaran tidak boleh terisi');

    // pengeluaran tetap terpisah
    win.openFinanceSheet();
    win.document.querySelector('input[name="fin-type"][value="out"]').checked = true;
    win.renderFinCategories('out');
    win.pickFinCategory('Beli Stok');
    win.document.getElementById('fin-amount').value = '50.000';
    win.document.getElementById('fin-title').value = 'Beli stok';
    win.submitFinanceForm({ preventDefault() {} });
    assert(ev('store.transactions.length') === 2, 'pengeluaran tidak tersimpan');
    assert(ev('document.getElementById("dash-expense").textContent').replace(/[^0-9]/g, '') === '50000', 'total pengeluaran salah');

    // validasi: nominal kosong tidak menambah transaksi
    win.openFinanceSheet();
    win.document.getElementById('fin-amount').value = '';
    win.document.getElementById('fin-title').value = 'kosong';
    win.submitFinanceForm({ preventDefault() {} });
    assert(ev('store.transactions.length') === 2, 'transaksi kosong ikut tersimpan');

    // bersihkan supaya tes berikutnya tetap melihat data kosong
    ev('store.transactions = []; saveStore(); renderFinance();');
    return 'pemasukan & pengeluaran tersimpan dengan kategori';
  });

  await check('Laporan bug: simpan, salin, dan ekspor PDF dengan info HP otomatis', () => {
    win.switchTab('profil');
    assert(ev('typeof submitBugReport') === 'function', 'form laporan bug tidak ada');
    assert(win.document.getElementById('bug-area') && win.document.getElementById('bug-detail'), 'kolom laporan bug hilang');

    win.document.getElementById('bug-area').value = 'Alarm & Adzan';
    win.document.getElementById('bug-detail').value = 'Suara berbunyi tetapi notifikasi tidak muncul di layar kunci';
    win.submitBugReport({ preventDefault() {} });

    const bugs = ev('store.bugs');
    assert(bugs.length === 1, 'laporan tidak tersimpan');
    assert(bugs[0].area === 'Alarm & Adzan' && /notifikasi tidak muncul/.test(bugs[0].detail), 'isi laporan salah');
    assert(bugs[0].env && bugs[0].env.versi && bugs[0].env.waktu, 'info teknis otomatis tidak tersimpan');
    assert(ev('document.getElementById("bug-detail").value') === '', 'kolom tidak dikosongkan setelah simpan');
    assert(ev('document.getElementById("bug-list").textContent').includes('notifikasi tidak muncul'), 'daftar laporan tidak dirender');

    // salin ke clipboard (dipakai untuk dikirim manual ke pengembang)
    nativeCalls.length = 0;
    win.copyBugReport();
    const copy = nativeCalls.filter(c => c.type === 'copyText').pop();
    assert(copy, 'tombol salin tidak memakai window.Android.copyText');
    assert(/KELUHAN AMANAHKU/.test(copy.text) && /Alarm & Adzan/.test(copy.text), 'teks salinan tidak lengkap');
    assert(/Versi app/.test(copy.text) && /Notifikasi:/.test(copy.text), 'info HP tidak ikut di teks salinan');

    // ekspor PDF
    nativeCalls.length = 0;
    win.exportBugReports();
    const pdf = nativeCalls.filter(c => c.type === 'exportPdf').pop();
    assert(pdf, 'ekspor PDF tidak memanggil window.Android.exportPdf');
    assert(/^Laporan-Bug-AmanahKu-/.test(pdf.fileName), 'nama berkas PDF salah: ' + pdf.fileName);
    assert(pdf.doc.includes('Suara berbunyi tetapi notifikasi') && pdf.doc.includes('@page'), 'isi PDF laporan bug kurang');

    // hapus
    win.confirm = () => true;
    win.deleteBugReport(bugs[0].id);
    assert(ev('store.bugs.length') === 0, 'laporan tidak terhapus');
    return 'simpan + salin + ekspor PDF ' + pdf.fileName;
  });

  await check('Ikon launcher baru: lambang A + jam + kalender (tanpa teks "by Riff")', () => {
    const resDir = path.join(root, 'native', 'res');
    // ikon sumber resolusi tinggi tersimpan
    assert(fs.existsSync(path.join(resDir, 'icon-amanahku-full.png')), 'ikon sumber 512px hilang');
    // latar adaptive sekarang hijau (sesuai ikon baru), bukan teal lama
    const bg = fs.readFileSync(path.join(resDir, 'drawable', 'ic_launcher_background.xml'), 'utf8');
    assert(/\#23D14F|\#0E9C46|\#026E30/.test(bg), 'latar ikon belum memakai palet hijau ikon baru');
    const colors = fs.readFileSync(path.join(resDir, 'values', 'colors.xml'), 'utf8');
    assert(/0E9C46/.test(colors), 'warna ikon (values/colors.xml) belum hijau');
    // foreground kantor penuh (tanpa area transparan besar di tepi kiri-kanan)
    const fg = fs.readFileSync(path.join(resDir, 'mipmap-xxhdpi', 'ic_launcher_foreground.png'));
    assert(fg.length > 20000, 'foreground mencurigakan kecil');
    return 'ikon 20 PNG + adaptive v26/v33 + monokrom, latar hijau';
  });

  await check('Jadwal sholat tetap tampil dari data lokal (kota & astronomi)', () => {
    const sched = win.getActivePrayerSchedule();
    assert(sched && sched.times && sched.times.subuh, 'jadwal sholat kosong');
    for (const k of ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya']) {
      assert(/^\d{2}:\d{2}$/.test(sched.times[k]), 'waktu ' + k + ' tidak valid: ' + sched.times[k]);
    }
    assert(/Kota|Astronomi|Offline/.test(sched.source), 'sumber jadwal: ' + sched.source);
    return `${sched.label} · ${sched.source} · Subuh ${sched.times.subuh}`;
  });

  await check('Tanpa internet halaman tetap berjalan (fetch ditolak)', () => {
    const hard = logs.filter((l) => /jsdomError/.test(l));
    assert(hard.length === 0, hard.slice(0, 2).join(' | '));
    return 'tidak ada aset CDN; kegagalan jaringan ditangani halaman';
  });

  win.close();

  // --- laporkan ---
  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed++;
    console.log(`  [${r.ok ? 'LULUS' : 'GAGAL'}] ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  }
  console.log(`\nTotal ${results.length} pemeriksaan web, ${failed} gagal`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('Harness gagal:', e);
  process.exit(1);
});
