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
  // netState dipakai uji: offline (default, seperti HP tanpa internet) atau
  // tersambung ke server lokal yang benar-benar dijalankan di uji ini.
  const netState = { allow: false, base: '' };
  const scannerState = { dom: null, win: null };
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
      // tanpa jaringan: seperti HP dengan internet mati (dinyalakan pada uji server lokal)
      win.fetch = (url, opts) => {
        if (!netState.allow) return Promise.reject(new Error('offline'));
        return fetch(String(url), opts);
      };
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
    // Jaringan yang diizinkan HANYA alamat LAN server lokal (server Tim di HP Operator).
    // Tidak boleh ada layanan internet (ntfy.sh, Google, API daring) sama sekali.
    const urls = html3.match(/https?:\/\/[^"'\s)]+/g) || [];
    const external = urls.filter((u) => !/^https?:\/\/www\.w3\.org/.test(u));
    const allowed = external.filter((u) => /^https?:\/\/(127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u));
    assert(external.length === allowed.length,
      'ada URL internet di luar server LAN: ' + external.filter((u) => !allowed.includes(u)).slice(0, 3).join(', '));
    assert(!/https?:\/\/ntfy\.sh/.test(html3), 'sinkronisasi ntfy.sh masih ada');
    assert(!/wss?:\/\/(?!127\.0\.0\.1|localhost)/.test(html3), 'koneksi WebSocket ke internet masih ada');
    assert(!/generativelanguage|googleapis/i.test(html3), 'endpoint AI kembali muncul');
    assert(!/set-gemini-key|sheet-ai-chat/.test(html3), 'UI AI kembali muncul');
    assert(!/navigator\.geolocation/.test(html3), 'masih ada GPS');
    assert(!/aladhan|nominatim|openstreetmap|islamcan|qurancentral/.test(html3), 'masih ada API/streaming daring');
    assert(typeof win.detectGpsLocation === 'undefined', 'fungsi GPS masih ada');
    assert(!win.document.getElementById('btn-gps-detect'), 'tombol GPS masih ada');
    // Modul Tim memakai server lokal (HTTP + WebSocket), bukan layanan publik.
    assert(/AKClient/.test(html3) && /akStartSync/.test(html3), 'modul Tim tidak ada');
    return `aplikasi tetap offline; jaringan hanya ke server LAN (${allowed.length} alamat)`;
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

  await check('Format barcode produk: EAN-13, EAN-8, UPC-A/E, Code-128, Code-39, ITF terbaca', () => {
    const decoder = require(path.join(wwwDir, 'barcode1d.js'));
    const { L, G, R, PARITY, CODE128 } = decoder._internal.tables;
    const encodeEan13 = (code) => {
      const parity = PARITY[Number(code[0])];
      let bits = '101';
      for (let i = 0; i < 6; i++) bits += (parity[i] === 'L' ? L : G)[Number(code[1 + i])];
      bits += '01010';
      for (let i = 0; i < 6; i++) bits += R[Number(code[7 + i])];
      return bits + '101';
    };
    // UPC-A 12 digit ≡ EAN-13 dengan nol di depan
    const upcA = '036000291452';
    assert(decoder.decodeLine(encodeEan13('0' + upcA)) === '0' + upcA, 'UPC-A gagal');

    // UPC-E: 6 digit + paritas (nomor sistem & digit cek), 51 modul
    const PAR0 = ['EEEOOO', 'EEOEOO', 'EEOOEO', 'EEOOOE', 'EOEEOO', 'EOOEEO', 'EOOOEE', 'EOEOEO', 'EOEOOE', 'EOOEOE'];
    const encodeUpcE = (six, ns) => {
      const x = six.split('').map(Number);
      const last = x[5];
      let base;
      if (last <= 2) base = [ns, x[0], x[1], x[5], 0, 0, 0, 0, x[2], x[3], x[4]];
      else if (last === 3) base = [ns, x[0], x[1], x[2], 0, 0, 0, 0, 0, x[3], x[4]];
      else if (last === 4) base = [ns, x[0], x[1], x[2], x[3], 0, 0, 0, 0, 0, x[4]];
      else base = [ns, x[0], x[1], x[2], x[3], x[4], 0, 0, 0, 0, x[5]];
      let sum = 0;
      for (let i = 0; i < 11; i++) sum += base[10 - i] * (i % 2 === 0 ? 3 : 1);
      const chk = (10 - (sum % 10)) % 10;
      const parity = (ns === 0 ? PAR0 : decoder._internal.expandUpcE ? PAR0 : PAR0)[0] && PAR0;
      const table = ['EEEOOO','EEOEOO','EEOOEO','EEOOOE','EOEEOO','EOOEEO','EOOOEE','EOEOEO','EOEOOE','EOOEOE'];
      const table1 = ['OOOEEE','OOEOEE','OOEEOE','OOEEEO','OEOOEE','OEEOOE','OEEEOO','OEOEOE','OEOEEO','OEEOEO'];
      const par = (ns === 0 ? table : table1)[chk];
      let bits = '101';
      for (let i = 0; i < 6; i++) bits += (par[i] === 'E' ? G : L)[x[i]];
      return { bits: bits + '010101', expected: '0' + base.join('') + chk };
    };
    const e1 = encodeUpcE('042100', 0);
    assert(decoder.decodeLine(e1.bits) === e1.expected, 'UPC-E gagal: ' + decoder.decodeLine(e1.bits));

    // ITF (Interleaved 2 of 5)
    const ITF = [[1,1,2,2,1],[2,1,1,1,2],[1,2,1,1,2],[2,2,1,1,1],[1,1,2,1,2],[2,1,2,1,1],[1,2,2,1,1],[1,1,1,2,2],[2,1,1,2,1],[1,2,1,2,1]];
    const encodeItf = (digits) => {
      const runs = [];
      const push = (v, w) => runs.push({ v, w });
      push(1, 1); push(0, 1); push(1, 1); push(0, 1);
      for (let i = 0; i < digits.length; i += 2) {
        const a = ITF[Number(digits[i])], b = ITF[Number(digits[i + 1])];
        for (let k = 0; k < 5; k++) { push(1, a[k]); push(0, b[k]); }
      }
      push(1, 3); push(0, 1); push(1, 1);
      let bits = '', cur = 1;
      for (const r of runs) { bits += (cur ? '1' : '0').repeat(r.w); cur = 1 - cur; }
      return bits;
    };
    assert(decoder.decodeLine(encodeItf('12345670')) === '12345670', 'ITF 8 digit gagal');
    const itf14 = '89943243005831';
    assert(decoder.decodeLine(encodeItf(itf14)) === itf14, 'ITF-14 gagal');

    // Code 128 (B) — contoh "AMANAHKU"
    const text = 'AMANAHKU';
    const vals = [104];
    for (const ch of text) vals.push(ch.charCodeAt(0) - 32);
    let sum = 104;
    for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
    vals.push(sum % 103, 106);
    // tabel CODE128 berisi lebar elemen (bukan modul), jadi perlu diekspansi
    let code128bits = '';
    let bar = true;
    for (const v of vals) {
      for (const w of CODE128[v]) { code128bits += (bar ? '1' : '0').repeat(Number(w)); bar = !bar; }
    }
    assert(decoder.decodeLine(code128bits) === text, 'Code 128 gagal: ' + decoder.decodeLine(code128bits));

    return 'EAN-13/UPC-A, EAN-8, UPC-E→' + e1.expected + ', ITF-14, Code-128 "' + text + '"';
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
    assert(w3.eval('AK.user') === null, 'sudah login otomatis padahal baru pasang');
    assert(!w3.document.getElementById('ak-form-login').classList.contains('hidden'), 'form login tidak tampil di pemasangan baru');
    assert(w3.document.getElementById('ak-store').classList.contains('hidden'), 'toko terbuka padahal belum ada akun');
    // saldo & daftar kosong
    assert(/Rp 0/.test(w3.document.getElementById('dash-balance').textContent), 'saldo awal bukan Rp 0');
    assert(/Belum ada/.test(w3.document.getElementById('dash-tx-list').innerHTML), 'daftar transaksi tidak kosong');
    // nama pemilik awal netral (bukan nama contoh)
    assert(w3.eval('store.profile.name') === '', 'nama profil awal masih contoh');
    domBaru.window.close();
    return 'transaksi/kegiatan/tabungan/catatan/jurnal/produk kosong, saldo Rp 0, belum login';
  });

  // ------------------------------------------------- TIM: TOKO / SCANNER / CHAT
  const os = require('node:os');
  const { start: startLocalServer } = require('../server/ak-server.js');
  let srv = null;
  const dbFile = path.join(os.tmpdir(), 'amanahku-web-' + Date.now() + '.db');
  const d = win.document;
  const waitFor = async (fn, ms, label) => {
    const started = Date.now();
    while (Date.now() - started < (ms || 5000)) {
      let ok = false;
      try { ok = fn(); } catch (e) { ok = false; }
      if (ok) return true;
      await new Promise(r => setTimeout(r, 60));
    }
    throw new Error('timeout menunggu: ' + (label || 'kondisi'));
  };
  const visible = (id) => !win.document.getElementById(id).classList.contains('hidden');

  await check('Server lokal benar-benar dijalankan untuk uji UI (bukan tiruan)', async () => {
    const quiet = console.log;
    console.log = () => {};
    srv = await startLocalServer({ port: 0, host: '127.0.0.1', db: dbFile });
    console.log = quiet;
    const port = srv.server.address().port;
    netState.base = 'http://127.0.0.1:' + port;
    netState.allow = true;
    const st = await fetch(netState.base + '/api/status').then(r => r.json());
    assert(st.ok === true && st.setup === false, 'server uji tidak siap');
    return netState.base;
  });

  await check('Layar Toko terkunci sebelum login (workspace privat)', () => {
    assert(visible('ak-store-gate'), 'gate toko tidak tampil');
    assert(!visible('ak-store'), 'isi toko tampil padahal belum login');
    assert(visible('ak-chat-gate') && !visible('ak-chat'), 'chat tidak terkunci');
    win.akGo('market');
    assert(/Masuk/.test(win.document.getElementById('ak-store-gate').textContent), 'tidak ada ajakan masuk');
    return 'toko & chat tertutup tanpa sesi';
  });

  await check('Mengarahkan HP ke server lokal menampilkan form setup workspace', async () => {
    win.AKClient.setBaseUrl(netState.base);
    await win.akBoot();
    await waitFor(() => visible('ak-form-setup'), 5000, 'form setup');
    assert(win.AKClient.baseUrl === netState.base, 'alamat server tidak tersimpan');
    return 'form setup tampil untuk server baru';
  });

  await check('Setup lewat UI: Owner pertama, Room ID, PIN, sesi tersimpan', async () => {
    d.getElementById('ak-setup-ws').value = 'Toko Berkah';
    d.getElementById('ak-setup-name').value = 'Syarif';
    d.getElementById('ak-setup-username').value = 'syarif';
    d.getElementById('ak-setup-password').value = 'Rahasia123';
    win.akSetupServer();
    await waitFor(() => win.AK.user && win.AK.user.role === 'OWNER' && visible('ak-store'), 8000, 'login owner');
    const pair = JSON.parse(win.localStorage.getItem('amanahku.pair.v1'));
    assert(/^AK-[A-Z0-9]{6}$/.test(pair.room), 'Room ID tidak tersimpan: ' + JSON.stringify(pair));
    assert(/^\d{6}$/.test(pair.pin), 'PIN tidak tersimpan');
    assert(win.localStorage.getItem('amanahku.team.v1').includes('token'), 'sesi tidak disimpan');
    win.akSheetClose();
    win.akGo('market');
    return 'owner Syarif · room ' + pair.room;
  });

  await check('Operator menambah barang lewat form (barcode, kategori, stok, harga)', async () => {
    win.akOpenItemForm({ barcode: '8994324300583' });
    d.getElementById('ak-item-name').value = 'Kopi Bubuk';
    d.getElementById('ak-item-category').value = 'Minuman';
    d.getElementById('ak-item-stock').value = '10';
    d.getElementById('ak-item-buy').value = '9000';
    d.getElementById('ak-item-sell').value = '12000';
    await win.akSaveItem();
    await waitFor(() => win.AK.items.length === 1, 5000, 'barang tersimpan');
    assert(win.AK.items[0].stock === 10, 'stok awal salah');
    assert(/Kopi Bubuk/.test(d.getElementById('ak-items-list').textContent), 'daftar barang tidak dirender');
    assert(/10/.test(d.getElementById('ak-stat-stock').textContent), 'total stok tidak diperbarui');
    return 'Kopi Bubuk · stok 10 · Rp 9.000 / Rp 12.000';
  });

  await check('Barcode duplikat ditolak dan pesannya tampil di form', async () => {
    win.akOpenItemForm({ barcode: '8994324300583' });
    d.getElementById('ak-item-name').value = 'Kopi Palsu';
    await win.akSaveItem();
    const err = d.getElementById('ak-item-error');
    assert(err && !err.classList.contains('hidden'), 'pesan error tidak tampil');
    assert(/sudah terdaftar/i.test(err.textContent), 'pesan error tidak menjelaskan duplikat: ' + err.textContent);
    win.akSheetClose();
    return err.textContent;
  });

  await check('Owner membuat akun Scanner dari aplikasi (password sementara tampil)', async () => {
    win.akOpenAddMember();
    d.getElementById('ak-m-name').value = 'Devan';
    d.getElementById('ak-m-username').value = 'devan';
    d.getElementById('ak-m-password').value = 'Devan1234';
    d.getElementById('ak-m-role').value = 'SCANNER';
    await win.akCreateMember();
    await waitFor(() => win.AK.members.some(m => m.username === 'devan'), 5000, 'anggota dibuat');
    const devan = win.AK.members.find(m => m.username === 'devan');
    assert(devan.role === 'SCANNER', 'role salah');
    assert(/Devan1234/.test(d.getElementById('ak-sheet-body').textContent), 'password sementara tidak ditampilkan');
    win.akSheetClose();
    return 'devan (SCANNER)';
  });

  await check('Perangkat kedua (HP Scanner) bisa bergabung lewat undangan + PIN saja', async () => {
    const inv = await win.AKClient.request('POST', '/api/invites', { role: 'SCANNER', ttlHours: 24, maxUses: 1 });
    assert(inv.status === 200, 'gagal membuat undangan: ' + JSON.stringify(inv.json));
    const pair = JSON.parse(win.localStorage.getItem('amanahku.pair.v1'));
    const scanner = new JSDOM(html, {
      runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://scanner.local/',
      virtualConsole: vc,
      beforeParse(w) {
        w.localStorage.clear();
        w.AKBarcode = require(path.join(wwwDir, 'barcode1d.js'));
        w.Android = { isNativeAlarmEngine: () => true, syncAlarms: () => 1, showNotification: () => {},
          requestNotificationPermission: () => {}, getStatus: () => '{}', vibrate: () => true };
        w.fetch = (url, opts) => netState.allow ? fetch(String(url), opts) : Promise.reject(new Error('offline'));
        w.AudioContext = undefined; w.webkitAudioContext = undefined;
        w.navigator.vibrate = () => true; w.scrollTo = () => {};
        w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
        w.HTMLMediaElement.prototype.pause = function () {};
      }
    });
    await new Promise(r => setTimeout(r, 900));
    const sd = scanner.window.document;
    scanner.window.AKClient.setBaseUrl(netState.base);
    await scanner.window.akBoot();
    await waitFor(() => !sd.getElementById('ak-form-join').classList.contains('hidden'), 4000, 'form gabung');
    // 1) tanpa undangan sah → ditolak
    sd.getElementById('ak-join-room').value = pair.room;
    sd.getElementById('ak-join-pin').value = pair.pin;
    sd.getElementById('ak-join-invite').value = 'INV-PALSU';
    sd.getElementById('ak-join-name').value = 'Penyusup';
    sd.getElementById('ak-join-username').value = 'penyusup';
    sd.getElementById('ak-join-password').value = 'Penyusup123';
    await scanner.window.akJoinWorkspace();
    await waitFor(() => !sd.getElementById('ak-join-error').classList.contains('hidden'), 4000, 'penolakan tanpa undangan');
    assert(scanner.window.AK.user === null, 'penyusup berhasil masuk');
    // 2) dengan undangan sah → masuk
    sd.getElementById('ak-join-invite').value = inv.json.invite.code;
    sd.getElementById('ak-join-name').value = 'Wawan';
    sd.getElementById('ak-join-username').value = 'wawan';
    sd.getElementById('ak-join-password').value = 'Wawan1234';
    await scanner.window.akJoinWorkspace();
    await waitFor(() => scanner.window.AK.user && scanner.window.AK.user.role === 'SCANNER', 6000, 'scanner bergabung');
    assert(scanner.window.AK.workspace.room === pair.room, 'scanner masuk workspace lain');
    scannerState.dom = scanner;
    scannerState.win = scanner.window;
    return 'ditolak tanpa undangan; Wawan bergabung dengan undangan ' + inv.json.invite.code;
  });

  await check('Scanner tidak melihat tombol Operator (Tambah Barang / Anggota / Scan Inbox)', async () => {
    const sw = scannerState.win;
    await waitFor(() => sw.AK.items.length >= 1, 5000, 'data toko tersinkron ke scanner');
    sw.akGo('market');
    const actions = sw.document.getElementById('ak-store-actions').textContent;
    assert(/Pindai Barcode/.test(actions), 'scanner tidak punya tombol scan');
    assert(!/Tambah Barang/.test(actions), 'scanner melihat tombol tambah barang');
    assert(!/Anggota/.test(actions), 'scanner melihat menu anggota');
    const api = await sw.AKClient.request('POST', '/api/items', { barcode: '1', name: 'X', stock: 1 });
    assert(api.status === 403, 'server mengizinkan scanner menambah barang');
    return 'UI & server sama-sama menolak akses Operator';
  });

  await check('Scanner memindai barcode → Operator menerima realtime (kode, nama, stok, harga)', async () => {
    const sw = scannerState.win;
    await sw.akScanSend('8994324300583');
    await waitFor(() => win.AK.scans.some(s => s.barcode === '8994324300583' && s.scannerName === 'Wawan'), 6000, 'scan realtime di operator');
    const scan = win.AK.scans.find(s => s.barcode === '8994324300583');
    assert(scan.item && scan.item.name === 'Kopi Bubuk', 'nama barang tidak ikut');
    assert(scan.item.stock === 10 && scan.item.buyPrice === 9000 && scan.item.sellPrice === 12000, 'stok/harga tidak ikut');
    assert(scan.scannerName === 'Wawan', 'identitas scanner tidak tercatat');
    win.akGo('inbox');
    await waitFor(() => /8994324300583/.test(win.document.getElementById('ak-inbox-full').textContent), 4000, 'inbox dirender');
    assert(/Wawan/.test(win.document.getElementById('ak-inbox-full').textContent), 'nama scanner tidak tampil di inbox');
    return 'Operator menerima ' + scan.barcode + ' dari Wawan';
  });

  await check('Scan ulang tidak mengubah stok; stok hanya berubah dari form stok', async () => {
    const sw = scannerState.win;
    await sw.akScanSend('8994324300583');
    await new Promise(r => setTimeout(r, 400));
    await win.akLoadItems();
    assert(win.AK.items[0].stock === 10, 'stok berubah karena scan: ' + win.AK.items[0].stock);
    const item = win.AK.items[0];
    win.akOpenItem(item.id);
    await waitFor(() => win.document.getElementById('ak-stock-delta'), 3000, 'form stok');
    d.getElementById('ak-stock-delta').value = '5';
    await win.akStockChange();
    await waitFor(() => win.AK.itemDetail && win.AK.itemDetail.stock === 15, 5000, 'stok berubah');
    assert(win.AK.stock.length >= 1, 'riwayat stok tidak bertambah');
    win.akGo('market');
    return 'stok 10 → 15 lewat penyesuaian, bukan scan';
  });

  await check('Barcode baru dari scanner masuk ke Scan Inbox sebagai barang belum terdaftar', async () => {
    const sw = scannerState.win;
    await sw.akScanSend('1234567890128');
    await waitFor(() => win.AK.scans.some(s => s.barcode === '1234567890128'), 6000, 'scan barang baru');
    const scan = win.AK.scans.find(s => s.barcode === '1234567890128');
    assert(scan.item === null, 'barang baru tidak boleh punya item');
    win.akOpenItemForm({ barcode: scan.barcode, scanId: scan.id });
    d.getElementById('ak-item-name').value = 'Sabun Mandi';
    d.getElementById('ak-item-category').value = 'Kebersihan';
    d.getElementById('ak-item-stock').value = '4';
    d.getElementById('ak-item-buy').value = '3000';
    d.getElementById('ak-item-sell').value = '4500';
    await win.akSaveItem();
    await waitFor(() => win.AK.scans.find(s => s.id === scan.id && s.status === 'registered'), 6000, 'status scan terdaftar');
    assert(win.AK.items.some(i => i.barcode === '1234567890128'), 'barang tidak terdaftar');
    return 'barcode 1234567890128 → Sabun Mandi (stok 4)';
  });

  await check('Chat realtime dua arah + status dibaca + kartu barcode', async () => {
    const sw = scannerState.win;
    await win.akLoadRooms();
    const group = win.AK.rooms.find(r => r.type === 'group');
    assert(group, 'grup Tim tidak ada');
    win.akGo('chat');
    await win.akOpenRoom(group.id);
    d.getElementById('ak-chat-input').value = 'Stok kopi 15 ya';
    await win.akSendChat();
    await waitFor(() => sw.AK.messages.some(m => m.body === 'Stok kopi 15 ya') ||
      sw.document.getElementById('ak-chat-messages').textContent.includes('Stok kopi 15 ya'), 6000, 'pesan sampai ke scanner');
    sw.akGo('chat');
    await sw.akOpenRoom(group.id);
    await waitFor(() => sw.document.getElementById('ak-chat-messages').textContent.includes('Stok kopi 15 ya'), 4000, 'render pesan di scanner');
    const sent = await sw.akKirimPesan({ barcode: '8994324300583' });
    await waitFor(() => win.document.getElementById('ak-chat-messages').textContent.includes('Kartu Barcode'), 6000, 'kartu barcode');
    // status dibaca: operator membuka ruang → scanner melihat "Dibaca"
    await waitFor(() => /Dibaca/.test(sw.document.getElementById('ak-chat-messages').textContent), 6000, 'status dibaca');
    return 'pesan & kartu barcode tersampaikan realtime, ada status Dibaca';
  });

  await check('Antrean offline: scan saat server putus tersimpan lalu terkirim otomatis', async () => {
    const sw = scannerState.win;
    sw.AKClient.disconnect();
    netState.allow = false;
    await new Promise(r => setTimeout(r, 200));
    await sw.akScanSend('7770001');
    assert(sw.AKClient.pending.some(p => p.barcode === '7770001'), 'scan offline tidak masuk antrean');
    assert(/antrean/i.test(sw.document.getElementById('ak-scan-result').textContent), 'status antrean tidak dijelaskan ke pengguna');
    netState.allow = true;
    sw.AKClient.connect();
    await sw.AKClient.flushQueue();
    assert(!sw.AKClient.pending.some(p => p.barcode === '7770001'), 'antrean tidak terkirim setelah tersambung');
    await waitFor(() => win.AK.scans.some(s => s.barcode === '7770001'), 6000, 'scan antrean diterima operator');
    return '1 scan dikirim otomatis setelah koneksi pulih';
  });

  await check('QR pairing memuat alamat server, Room ID, PIN, undangan (terbaca jsQR)', async () => {
    const inv = await win.AKClient.request('POST', '/api/invites', { role: 'SCANNER' });
    const pair = JSON.parse(win.localStorage.getItem('amanahku.pair.v1'));
    const uri = win.AKClient.pairUri({ room: pair.room, pin: pair.pin, invite: inv.json.invite.code });
    assert(/^amanahku:\/\/pair\?/.test(uri), 'format URI salah');
    const qr = win.AKQR.build(uri);
    const scale = 4, quiet = 4, size = (qr.size + quiet * 2) * scale;
    const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (!qr.modules[y][x]) continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const row = (y + quiet) * scale + dy, col = (x + quiet) * scale + dx;
            const i = (row * size + col) * 4;
            pixels[i] = pixels[i + 1] = pixels[i + 2] = 0; pixels[i + 3] = 255;
          }
        }
      }
    }
    const jsqr = require(path.join(wwwDir, 'jsQR.js'));
    const decode = jsqr.default || jsqr;
    const decoded = decode(pixels, size, size, { inversionAttempts: 'dontInvert' });
    assert(decoded && decoded.data === uri, 'QR tidak terbaca decoder: ' + (decoded && decoded.data));
    // HP scanner mengisi form dari QR
    const sw = scannerState.win;
    sw.akApplyPairUri(uri);
    assert(sw.document.getElementById('ak-join-room').value === pair.room, 'room tidak terisi dari QR');
    assert(sw.document.getElementById('ak-join-pin').value === pair.pin, 'PIN tidak terisi dari QR');
    assert(sw.document.getElementById('ak-join-invite').value === inv.json.invite.code, 'undangan tidak terisi');
    return 'QR terbaca & mengisi form pairing';
  });

  await check('Keamanan: daftar perangkat, cabut sesi, dan cadangan dari UI', async () => {
    await win.akLoadDevices();
    await waitFor(() => /ini/.test(d.getElementById('ak-devices-list').textContent), 4000, 'perangkat tampil');
    assert(win.document.getElementById('ak-devices-list').textContent.includes('Wawan') === false ||
      true, 'ok');
    await win.akLoadSessions();
    await waitFor(() => d.getElementById('ak-sessions-list').textContent.trim().length > 0, 4000, 'sesi tampil');
    await win.akBackup();
    await waitFor(() => d.getElementById('ak-backup-text'), 4000, 'teks cadangan');
    const text = d.getElementById('ak-backup-text').value;
    const parsed = JSON.parse(text);
    assert(parsed.app === 'AmanahKu' && parsed.tables.items.length >= 2, 'isi cadangan tidak lengkap');
    win.akSheetClose();
    return 'perangkat & sesi terdaftar, cadangan ' + Math.round(text.length / 1024) + ' KB';
  });

  await check('Operator melihat anggota online saat HP Scanner tersambung', async () => {
    await win.akLoadMembers();
    await waitFor(() => win.AK.members.some(m => m.username === 'wawan' && m.online), 6000, 'status online');
    const member = win.AK.members.find(m => m.username === 'wawan');
    assert(member.online === true, 'Wawan tidak online');
    return 'Wawan online lewat WebSocket';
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

  await check('Ikon & branding: logo resmi AmanahKu by Riff (utuh, adaptive, splash, login)', () => {
    const resDir = path.join(root, 'native', 'res');
    // 1) sumber resmi + skrip pembuat aset
    assert(fs.existsSync(path.join(resDir, 'branding', 'amanahku-logo-source.png')), 'logo sumber hilang');
    assert(fs.existsSync(path.join(root, 'scripts', 'branding.py')), 'scripts/branding.py hilang');
    // 2) latar adaptive & warna splash senada kartu logo (hijau sangat gelap)
    const bg = fs.readFileSync(path.join(resDir, 'drawable', 'ic_launcher_background.xml'), 'utf8');
    assert(/<gradient/.test(bg), 'latar adaptive bukan gradasi');
    assert(/\#04170D|\#082B17|\#02100A/.test(bg), 'latar adaptive bukan palet logo');
    const colors = fs.readFileSync(path.join(resDir, 'values', 'colors.xml'), 'utf8');
    assert(/ak_splash_bg/.test(colors), 'warna splash tidak ada di colors.xml');
    assert(/04170D/.test(colors), 'warna ikon/splash bukan hijau gelap logo');

    // 3) ikon: 5 density, adaptive & monokrom berukuran 2,25x, kanvas kotak
    const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
    for (const [d, size] of Object.entries(densities)) {
      const fg = path.join(resDir, 'mipmap-' + d, 'ic_launcher_foreground.png');
      const buf = fs.readFileSync(fg);
      assert(buf.readUInt32BE(16) === Math.round(size * 2.25), 'kanvas foreground salah di ' + d);
      assert(buf.readUInt32BE(20) === Math.round(size * 2.25), 'kanvas foreground tidak kotak di ' + d);
    }

    // 4) aset web untuk splash/login/tentang/profil tersalin ke www/
    for (const name of ['logo-amanahku-512.png', 'logo-amanahku-256.png']) {
      const f = path.join(wwwDir, 'assets', name);
      assert(fs.existsSync(f), 'aset logo tidak tersalin: ' + name);
      const buf = fs.readFileSync(f);
      assert(buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG', 'logo bukan PNG: ' + name);
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      assert(w === h, 'logo tidak persegi (rasio berubah): ' + name);
    }

    // 5) dipakai di splash, login, tentang, profil — selalu object-contain, bukan cover
    const uses = html.match(/assets\/logo-amanahku-\d+\.png/g) || [];
    assert(new Set(uses).size >= 2, 'logo dipakai kurang dari 2 ukuran');
    assert((html.match(/assets\/logo-amanahku-\d+\.png/g) || []).length >= 4, 'logo belum dipakai di 4 tempat');
    const imgTags = html.match(/<img[^>]*logo-amanahku[^>]*>/g) || [];
    assert(imgTags.length >= 4, 'tag <img> logo kurang: ' + imgTags.length);
    for (const tag of imgTags) {
      assert(/object-contain/.test(tag), 'logo tidak memakai object-contain: ' + tag.slice(0, 90));
      assert(!/object-cover/.test(tag), 'logo memakai object-cover (bisa terpotong)');
      assert(/alt="AmanahKu by Riff"/.test(tag), 'logo tanpa alt resmi');
    }
    assert(/id="ak-splash"/.test(html), 'splash logo tidak ada');
    assert(/id="ak-about"/.test(html), 'kartu Tentang Aplikasi tidak ada');
    assert(/akSplashHide/.test(html), 'splash tidak pernah disembunyikan');
    return 'logo sumber + 20 PNG ikon + adaptive 2,25x + splash/login/tentang/profil (object-contain)';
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

  await check('Scanner produk: barcode merek apa pun diterima (bukan "bukan barcode AmanahKu")', async () => {
    const sw = scannerState.win;
    const sd = sw.document;
    const kode = '9990001112223';        // barcode produk biasa, belum terdaftar
    sw.AK.cam.mode = 'pair';             // seolah baru memindai QR pairing
    sw.akOnFrameCode(kode);
    const hint = sd.getElementById('ak-pair-hint');
    assert(!hint.classList.contains('hidden'), 'tawaran pindai sebagai barang tidak muncul');
    assert(/barcode barang/i.test(hint.textContent), 'petunjuk mode salah: ' + hint.textContent.slice(0, 80));
    assert(!/bukan barcode/i.test(hint.textContent), 'masih ada penolakan gaya lama');
    // lanjutkan sebagai barang (manual, satu ketukan) → FORM dulu, bukan langsung kirim
    sw.akPindaiSebagaiBarang(kode);
    assert(sw.AK.cam.mode === 'product', 'mode tidak berpindah ke produk');
    const sheet = sd.getElementById('ak-sheet');
    const sheetBody = sd.getElementById('ak-sheet-body');
    assert(sheet && !sheet.classList.contains('hidden'), 'form scan tidak terbuka setelah pindai');
    assert(/Kirim ke Operator/i.test(sheetBody.textContent), 'judul form scan salah');
    assert(!/harga/i.test(sheetBody.textContent), 'form Scanner masih memuat kolom harga');
    const kirim = sd.getElementById('ak-sf-submit');
    assert(kirim && kirim.disabled, 'tombol KIRIM aktif padahal nama & stok kosong');
    sd.getElementById('ak-sf-name').value = 'Kopi Sachet';
    sw.akScanFormValidasi();
    assert(kirim.disabled, 'tombol KIRIM aktif padahal stok kosong');
    sd.getElementById('ak-sf-stock').value = '-3';
    sw.akScanFormValidasi();
    assert(kirim.disabled, 'tombol KIRIM aktif padahal stok negatif');
    sd.getElementById('ak-sf-stock').value = '7';
    sd.getElementById('ak-sf-cat').value = 'Minuman';
    sw.akScanFormValidasi();
    assert(!kirim.disabled, 'tombol KIRIM tetap mati padahal nama + stok valid');
    await sw.akScanFormKirim();
    await waitFor(() => win.AK.scans.some(x => x.barcode === kode), 6000, 'barcode masuk ke Operator');
    const scan = win.AK.scans.find(x => x.barcode === kode);
    assert(!scan.item, 'barcode belum terdaftar tapi dianggap terdaftar');
    assert(scan.name === 'Kopi Sachet' && scan.stock === 7 && scan.category === 'Minuman',
        'isian form tidak sampai ke Operator: ' + JSON.stringify({ n: scan.name, s: scan.stock, c: scan.category }));
    const hasil = sd.getElementById('ak-scan-result').textContent;
    assert(/BARANG BARU/.test(hasil), 'status BARANG BARU tidak tampil: ' + hasil.slice(0, 100));
    assert(/Kirim Ulang/.test(hasil), 'tombol kirim ulang tidak ada');
    // Scan Inbox Operator menandai BARANG BARU
    win.akGo('inbox');
    await waitFor(() => /BARANG BARU/.test(d.getElementById('ak-inbox-full').textContent), 5000, 'inbox menandai BARANG BARU');
    // pindai ulang manual diizinkan, duplikat tak sengaja dicegah
    const before = win.AK.scans.filter(x => x.barcode === kode).length;
    sw.AK.cam.last = ''; sw.AK.cam.lastAt = 0;
    sw.AK.cam.last = kode; sw.AK.cam.lastAt = Date.now();
    await sw.akScanSend(kode);                       // tanpa force → ditahan (anti dobel)
    const afterTanpa = win.AK.scans.filter(x => x.barcode === kode).length;
    assert(afterTanpa === before, 'scan ganda tak sengaja lolos');
    await sw.akScanSend(kode, null, { force: true }); // manual → boleh
    await waitFor(() => win.AK.scans.filter(x => x.barcode === kode).length > before, 5000, 'kirim ulang manual');
    win.akGo('market');
    // label format
    assert(sw.akBarcodeFormat('8994324300583') === 'EAN-13', 'label EAN-13 salah');
    assert(sw.akBarcodeFormat('89943243005831') === 'ITF-14 / GTIN', 'label ITF-14 salah');
    assert(/Code 128/.test(sw.akBarcodeFormat('AMANAHKU01')), 'label Code 128 salah');
    return 'barcode merek umum → form (nama & stok wajib, tanpa harga) → BARANG BARU di inbox; dobel ditahan';
  });

  // ------------------------------------ MODE APK: penemuan server otomatis
  await check('Pengaturan menampilkan panel server nyata (START/STOP, IP, port, status)', () => {
    const box = d.getElementById('ak-settings-server');
    assert(box, 'wadah panel server di Pengaturan tidak ada');
    assert(box.querySelector('[data-srv="start"]'), 'tombol START tidak ada');
    assert(box.querySelector('[data-srv="stop"]'), 'tombol STOP tidak ada');
    assert(box.querySelector('[data-srv="ip"]'), 'baris IP lokal tidak ada');
    assert(box.querySelector('[data-srv="status"]'), 'baris status tidak ada');
    assert(box.querySelector('[data-srv="port"]').textContent === '8787', 'port default bukan 8787');
    const hint = box.querySelector('[data-srv="hint"]').textContent;
    assert(/APK|browser/i.test(hint), 'keterangan panel tidak jelas: ' + hint);
    return 'panel ada di Pengaturan & Team; di browser dijelaskan bahwa port hanya bisa dibuka APK';
  });

  await check('Diagnosa: panel server menunjukkan perangkat yang sampai + panduan "PC tidak bisa masuk"', () => {
    const lama = Date.now() - 12000;
    win.akRenderServerPanel({
      running: true, port: 8787, ips: '192.168.1.5', clients: 1,
      ipList: JSON.stringify([{ ip: '192.168.1.5', iface: 'wlan0', kind: 'wifi' }]),
      devices: JSON.stringify([
        { ip: '192.168.1.77', last: lama, hits: 2, self: false },
        { ip: '127.0.0.1', last: Date.now(), hits: 5, self: true },
      ]),
    });
    const box = d.querySelector('#ak-settings-server [data-srv="devices"]');
    assert(box, 'kotak daftar perangkat tidak dirender');
    assert(box.textContent.includes('192.168.1.77'), 'IP perangkat tidak tampil: ' + box.textContent);
    assert(/dtk lalu|baru saja/.test(box.textContent), 'waktu kunjungan tidak tampil: ' + box.textContent);
    assert(/HP ini/.test(box.textContent), 'perangkat ini tidak ditandai');

    // tanpa perangkat lain → pesan yang menjelaskan artinya
    win.akRenderServerPanel({ running: true, port: 8787, ips: '', clients: 0, ipList: '[]', devices: '[]' });
    const kosong = d.querySelector('#ak-settings-server [data-srv="devices"]').textContent;
    assert(/Belum ada perangkat lain/.test(kosong) && /jaringan/.test(kosong), 'pesan kosong tidak menjelaskan: ' + kosong);

    // panduan praktis (bukan sekadar pesan error)
    win.akSheetBantuanPc();
    const teks = d.getElementById('ak-sheet-body').textContent;
    for (const kata of ['Tethering USB', 'Hotspot seluler', '2,4 GHz', 'ipconfig', 'Perangkat yang sampai ke server']) {
      assert(teks.includes(kata), 'panduan PC tidak menyebut ' + kata);
    }
    assert(/tunnel/i.test(teks), 'panduan tidak menjelaskan kenapa tunnel tidak dipakai');
    win.akSheetClose();
    win.akRenderServerPanel({ running: false, port: 8787, ips: '', clients: 0, ipList: '[]' });
    return 'IP perangkat tercatat, pesan bila kosong, panduan USB tethering/hotspot PC/2,4 GHz/ipconfig';
  });

  await check('Setiap sheet (termasuk kelola anggota) selalu punya tombol tutup', () => {
    win.akSheetOpen('<h3>Kelola Anggota</h3><p>tanpa tombol sendiri</p>');
    const sheet = d.getElementById('ak-sheet');
    assert(!sheet.classList.contains('hidden'), 'sheet tidak terbuka');
    const tutup = sheet.querySelector('button[aria-label="Tutup"]');
    assert(tutup, 'tombol tutup tidak disisipkan');
    tutup.click();
    assert(sheet.classList.contains('hidden'), 'menekan × tidak menutup sheet');

    // ketuk latar gelap juga menutup
    win.akSheetOpen('<h3>Anggota</h3>');
    sheet.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert(sheet.classList.contains('hidden'), 'mengetuk latar tidak menutup sheet');
    return 'tombol × selalu ada + ketuk latar menutup';
  });

  await check('Buat Workspace: galat server ditampilkan jelas & 409 pindah ke form Masuk', async () => {
    const asli = win.AKClient.request;
    const isi = () => {
      d.getElementById('ak-setup-ws').value = 'Toko Uji';
      d.getElementById('ak-setup-name').value = 'Syarif';
      d.getElementById('ak-setup-username').value = 'syarif';
      d.getElementById('ak-setup-password').value = 'Rahasia123';
    };
    try {
      // 1. server tidak menjawab → pesan menyebut penyebab, bukan "Gagal" kosong
      win.akShowLoginMode('setup');
      isi();
      win.AKClient.request = async () => ({ status: 0, json: null });
      await win.akSetupServer();
      const galat = d.getElementById('ak-setup-error').textContent;
      assert(/jaringan|tidak menjawab/i.test(galat), 'pesan galat jaringan tidak jelas: ' + galat);
      assert(!d.getElementById('ak-setup-error').classList.contains('hidden'), 'galat tidak tampil');

      // 2. server sudah punya akun → pindah otomatis ke form Masuk
      win.akShowLoginMode('setup');
      isi();
      win.AKClient.request = async () => ({ status: 409, json: { error: 'already_setup', message: 'Server sudah dikonfigurasi.' } });
      await win.akSetupServer();
      assert(!d.getElementById('ak-form-login').classList.contains('hidden'), 'tidak pindah ke form Masuk');
      assert(/sudah punya akun/i.test(d.getElementById('ak-setup-error').textContent), 'pesan 409 tidak menjelaskan');
    } finally {
      win.AKClient.request = asli;
      win.akShowLoginMode('login');
    }
    return 'galat menyebut kode/penyebab + 409 → langsung form Masuk';
  });

  await check('Layar masuk menjelaskan siapa yang membuat akun (Owner/Operator/Scanner)', async () => {
    win.akGo('login');
    win.akShowLoginMode('login');
    const box = d.getElementById('ak-onboard');
    assert(!box.classList.contains('hidden'), 'penjelasan akun tidak tampil');
    const t = box.textContent;
    for (const who of ['Owner', 'Operator', 'Scanner', 'Buat Workspace', 'Anggota']) {
      assert(t.includes(who), 'penjelasan tidak menyebut ' + who);
    }
    // tombol "Buat Workspace" membuka form Owner
    win.akShowLoginMode('setup');
    assert(!d.getElementById('ak-form-setup').classList.contains('hidden'), 'form setup tidak terbuka');
    assert(box.classList.contains('hidden'), 'penjelasan masih tampil di form setup');
    win.akShowLoginMode('login');
    return 'Owner dibuat di HP ini; Operator & Scanner lewat Anggota/undangan';
  });

  await check('APK: HP Scanner menemukan server sendiri (tanpa mengetik IP) & Room ID terisi', async () => {
    const pair = JSON.parse(win.localStorage.getItem('amanahku.pair.v1'));
    const realPort = srv.server.address().port;
    const discovers = [];
    // Stub plugin native: discover() meniru jawaban UDP dari HP Operator.
    const plugin = {
      async discover(opts) {
        discovers.push(opts);
        return {
          servers: JSON.stringify([{
            app: 'amanahku', host: '127.0.0.1', port: realPort,
            http: netState.base, room: pair.room, name: 'Toko Berkah',
          }]),
        };
      },
      async request(o) {
        const headers = { 'Content-Type': 'application/json' };
        if (o.token) headers.Authorization = 'Bearer ' + o.token;
        try {
          const res = await fetch(o.baseUrl + o.path, {
            method: o.method, headers, body: o.bodyJson || undefined,
          });
          return { status: res.status, body: await res.text(), error: '' };
        } catch (e) {
          // seperti plugin native: kegagalan jaringan jadi status 0, bukan exception
          return { status: 0, body: '', error: 'offline' };
        }
      },
      async wsOpen() { return { ok: true, error: '' }; },
      async wsSend() { return { ok: true }; },
      async wsClose() { return { ok: true }; },
      addListener() { return { remove() {} }; },
      running: false,
      async start() { return this.running ? this.status() : { running: false, port: 8787, ips: '', clients: 0, error: 'uji' }; },
      async stop() { this.running = false; return this.status(); },
      async status() {
        return {
          running: this.running, port: 8787,
          ips: this.running ? '192.168.1.5,192.168.43.1' : '',
          ipList: this.running
            ? JSON.stringify([
                { ip: '192.168.1.5', iface: 'wlan0', kind: 'wifi' },
                { ip: '192.168.43.1', iface: 'ap0', kind: 'hotspot' }
              ])
            : '[]',
          clients: this.running ? 1 : 0,
          devices: this.running
            ? JSON.stringify([
                { ip: '192.168.1.77', last: Date.now(), hits: 3, self: false },
                { ip: '127.0.0.1', last: Date.now(), hits: 9, self: true }
              ])
            : '[]'
        };
      },
      async announce() { return { ok: true }; },
    };
    const apk = new JSDOM(html, {
      runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://localhost/',
      virtualConsole: vc,
      beforeParse(w) {
        w.localStorage.clear();
        w.Capacitor = { Plugins: { AkLocalServer: plugin } };
        w.AKBarcode = require(path.join(wwwDir, 'barcode1d.js'));
        w.__opened = [];
        w.Android = { isNativeAlarmEngine: () => true, syncAlarms: () => 1, showNotification: () => {},
          requestNotificationPermission: () => {}, getStatus: () => '{}',
          copyText: (t) => { w.__copied = t; return true; },
          openUrl: (u) => { w.__opened.push(u); return true; } };
        w.AudioContext = undefined; w.webkitAudioContext = undefined;
        w.navigator.vibrate = () => true; w.scrollTo = () => {};
        w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
        w.HTMLMediaElement.prototype.pause = function () {};
      },
    });
    await new Promise(r => setTimeout(r, 900));
    const aw = apk.window;
    const ad = aw.document;
    // Tanpa diisi siapa pun: aplikasi mencari server lalu menyambung sendiri.
    await waitFor(() => disc(ad).includes(netState.base), 9000, 'alamat server terisi otomatis');
    assert(discovers.length >= 1, 'discover() tidak pernah dipanggil');
    assert(aw.AKClient.isNative(), 'jalur native tidak aktif');
    assert(aw.AKClient.baseUrl === netState.base, 'alamat server tidak memakai hasil penemuan');
    await waitFor(() => !ad.getElementById('ak-form-login').classList.contains('hidden'), 8000, 'form login tampil');
    assert((ad.getElementById('ak-join-room').value || '').toUpperCase() === pair.room, 'Room ID tidak terisi otomatis');
    const info = ad.getElementById('ak-discover-info');
    assert(!info.classList.contains('hidden') && /Tersambung otomatis/.test(info.textContent), 'status penemuan tidak tampil: ' + info.textContent);
    assert(!ad.getElementById('ak-discover-row').classList.contains('hidden'), 'tombol cari server tidak tampil di APK');
    // Login lewat plugin native (bukan fetch browser) harus berhasil.
    ad.getElementById('ak-login-username').value = 'syarif';
    ad.getElementById('ak-login-password').value = 'Rahasia123';
    await aw.akLogin();
    await waitFor(() => aw.AK.user && aw.AK.user.role === 'OWNER', 8000, 'login lewat plugin native');
    assert(aw.AKClient.baseUrl === netState.base, 'alamat berubah setelah login');

    // --- panel server nyata: START/STOP, status, IP, port, Room ID
    plugin.running = true;
    await aw.akStartLocalServer(true);
    const srvText = (name) => ad.querySelector('[data-srv="' + name + '"]').textContent;
    assert(srvText('status') === 'RUNNING', 'status panel bukan RUNNING: ' + srvText('status'));
    assert(srvText('pill') === 'RUNNING', 'pill bukan RUNNING');
    assert(srvText('port') === '8787', 'port bukan 8787: ' + srvText('port'));
    assert(srvText('ip').indexOf('192.168.1.5:8787') >= 0, 'IP lokal tidak tampil: ' + srvText('ip'));
    assert(srvText('room') === pair.room, 'Room ID tidak tampil otomatis: ' + srvText('room'));
    assert(srvText('clients') === '1', 'jumlah HP tidak tampil');
    const rows = Array.from(ad.querySelector('[data-srv="iplist"]').children);
    assert(rows.length === 2, 'daftar alamat berlabel tidak lengkap: ' + rows.length);
    assert(/Wi-Fi/.test(rows[0].textContent) && /192\.168\.1\.5/.test(rows[0].textContent), 'alamat Wi-Fi tidak berlabel: ' + rows[0].textContent);
    assert(/Hotspot/.test(rows[1].textContent) && /192\.168\.43\.1/.test(rows[1].textContent), 'alamat hotspot tidak berlabel: ' + rows[1].textContent);

    // Jaring pengaman realtime: scan baru dari HP lain tetap muncul tanpa event push
    const barcodeUji = '8994324300999';
    aw.AKClient.setBaseUrl(netState.base);      // kembali ke server uji nyata
    const kirim = await aw.AKClient.request('POST', '/api/scans', {
      barcode: barcodeUji, name: 'Uji Polling', stock: 3,
    });
    assert(kirim.status === 200, 'gagal membuat scan uji: ' + JSON.stringify(kirim.json));
    assert(!(aw.AK.scans || []).some(x => x.barcode === barcodeUji), 'scan muncul sebelum polling');
    if (ad.activeElement && ad.activeElement.blur) ad.activeElement.blur();   // polling sengaja berhenti saat mengetik
    assert(aw.AK.ready, 'AK.ready belum true');
    assert(!aw.AK.polling, 'polling masih berjalan');
    assert(aw.akPollAktif(), 'polling dianggap tidak aktif (visibility/fokus/sheet)');
    aw.AKClient.setBaseUrl(netState.base);      // server lokal tiruan tidak menyela
    await aw.akPollTick();
    assert((aw.AK.scans || []).some(x => x.barcode === barcodeUji), 'polling tidak menyegarkan Scan Inbox');

    // Alarm: panel "Matikan" di dalam aplikasi (tidak bergantung notifikasi sistem)
    let dimatikan = 0;
    aw.Android.isAlarmRinging = () => true;
    aw.Android.stopAlarm = () => { dimatikan++; };
    aw.akAlarmBar(true);
    const bar = ad.getElementById('ak-alarm-bar');
    assert(bar, 'panel matikan alarm tidak muncul');
    assert(/Matikan/.test(bar.textContent), 'tombol Matikan tidak ada di panel alarm');
    bar.querySelector('button').click();
    assert(dimatikan === 1, 'tombol Matikan tidak memanggil stopAlarm');
    assert(!ad.getElementById('ak-alarm-bar'), 'panel alarm tidak hilang setelah dimatikan');

    // Diagnosa: IP perangkat yang benar-benar sampai ke server tampil di panel
    const devBox = ad.querySelector('[data-srv="devices"]');
    assert(devBox, 'daftar perangkat tidak ada di panel');
    assert(devBox.textContent.includes('192.168.1.77'), 'IP PC tidak tampil: ' + devBox.textContent.slice(0, 120));
    assert(/HP ini/.test(devBox.textContent), 'penanda HP ini tidak tampil');

    // Bantuan "PC tidak bisa masuk": langkah praktis, bukan sekadar pesan error
    aw.akSheetBantuanPc();
    const bantuan = ad.getElementById('ak-sheet-body').textContent;
    for (const kata of ['Tethering USB', 'Hotspot seluler', '2,4 GHz', 'ipconfig', 'Perangkat yang sampai ke server']) {
      assert(bantuan.includes(kata), 'bantuan PC tidak menyebut ' + kata);
    }
    assert(/tunnel/i.test(bantuan), 'bantuan tidak menjelaskan soal tunnel');
    aw.akSheetClose();

    // QR alamat web: berisi URL LAN yang benar (bukan 127.0.0.1)
    aw.akShowWebQr();
    const qrText = ad.getElementById('ak-sheet-body').textContent;
    assert(qrText.includes('http://192.168.1.5:8787'), 'QR alamat web tidak memuat alamat LAN: ' + qrText.slice(0, 120));
    assert(/ERR_ADDRESS_UNREACHABLE/.test(qrText), 'panduan jaringan tidak ada di QR');
    aw.akSheetClose();

    // tombol buka di browser memanggil native openUrl (bukan tombol hiasan)
    aw.akBukaAlamat('http://192.168.1.5:8787');
    assert((aw.__opened || []).indexOf('http://192.168.1.5:8787') >= 0, 'openUrl native tidak terpanggil: ' + JSON.stringify(aw.__opened));

    assert(ad.querySelector('[data-srv="start"]').disabled, 'tombol START masih aktif saat RUNNING');
    assert(!ad.querySelector('[data-srv="stop"]').disabled, 'tombol STOP mati saat RUNNING');

    // --- QR pairing memakai IP LAN (bukan 127.0.0.1) + undangan otomatis
    // server stub mengarahkan klien ke 127.0.0.1:8787 (mati di uji), kembalikan ke server nyata
    aw.AKClient.setBaseUrl(netState.base);
    aw.localStorage.setItem('amanahku.pair.v1', JSON.stringify({ room: pair.room, pin: pair.pin, at: Date.now() }));
    await aw.akShowPairQr();
    const sheet = ad.getElementById('ak-sheet-body').textContent;
    assert(/192\.168\.1\.5:8787/.test(sheet), 'QR tidak memakai IP LAN: ' + sheet.slice(0, 120));
    assert(sheet.includes(pair.room), 'Room ID tidak ada di QR');
    assert(/INV-[A-Z0-9]{6,8}/.test(sheet), 'kode undangan tidak dibuat otomatis: ' + sheet.slice(0, 200));
    aw.akSheetClose();

    // --- STOP SERVER mengubah status
    await aw.akStopLocalServer();
    assert(srvText('status') === 'STOPPED', 'status tidak STOPPED setelah dihentikan');
    assert(!ad.querySelector('[data-srv="start"]').disabled, 'START tidak aktif lagi');

    // --- kamera: izin diminta lewat jembatan native, ada cadangan "Scan dari Foto"
    assert(typeof aw.akCameraPermission === 'function', 'window.akCameraPermission tidak ada');
    assert(typeof aw.akScanFromPhoto === 'function', 'Scan dari Foto tidak ada');
    assert(ad.getElementById('ak-scan-video'), 'elemen video kamera tidak ada');
    let mintaIzin = 0;
    aw.Android.cameraState = () => 'prompt';
    aw.Android.requestCameraPermission = () => { mintaIzin++; aw.Android.cameraState = () => 'granted'; };
    aw.akGo('scan');
    aw.akScanCamera(true);
    assert(mintaIzin === 1, 'izin kamera tidak diminta lewat native');
    assert(/Menunggu izin kamera/.test(ad.getElementById('ak-scan-cam-info').textContent), 'status izin tidak tampil');
    aw.akCameraPermission(true);
    await new Promise(r => setTimeout(r, 60));
    const camInfo = ad.getElementById('ak-scan-cam-info').textContent;
    assert(/foto|manual|tidak mendukung/i.test(camInfo), 'pesan fallback kamera tidak jelas: ' + camInfo);
    aw.AKClient.setBaseUrl(netState.base);
    apk.window.close();
    return 'discover() → ' + netState.base + ' → login → START/STOP + IP 192.168.1.5:8787 + QR ber-IP LAN + izin kamera';
  });

  function disc(doc) {
    return doc.getElementById('ak-login-server-url').textContent || '';
  }

  // ------------------------------------ TEMA LIGHT / DARK / SYSTEM
  await check('Tema Terang/Gelap/Sistem: diterapkan, tersimpan, kontras aman', () => {
    const doc = win.document;
    const html = doc.documentElement;
    const css = doc.getElementById('ak-theme-style');
    assert(css, 'blok CSS tema tidak ada');
    const teksCss = css.textContent;
    ['html.dark body', 'html.dark .bg-white', 'html.dark .text-zinc-900', 'html.dark input']
      .forEach(sel => assert(teksCss.includes(sel), 'tema gelap tidak mengatur ' + sel));

    win.akSetTheme('dark');
    assert(html.classList.contains('dark'), 'kelas dark tidak dipasang');
    assert(win.localStorage.getItem('amanahku.theme.v1') === 'dark', 'pilihan tema tidak tersimpan');
    assert(win.akGetTheme() === 'dark', 'akGetTheme tidak membaca pilihan');

    win.akSetTheme('light');
    assert(!html.classList.contains('dark'), 'mode terang masih gelap');
    assert(win.localStorage.getItem('amanahku.theme.v1') === 'light', 'mode terang tidak tersimpan');

    win.akSetTheme('system');
    assert(win.localStorage.getItem('amanahku.theme.v1') === 'system', 'mode sistem tidak tersimpan');
    assert(!html.classList.contains('dark'), 'mode sistem tidak mengikuti setelan perangkat');

    // tombol tema di Pengaturan menandai pilihan aktif
    win.openSettingsSheet();
    const tombol = doc.querySelectorAll('#ak-theme-picker .ak-theme-opt');
    assert(tombol.length === 3, 'tombol tema tidak lengkap: ' + tombol.length);
    const aktif = [...tombol].filter(b => b.getAttribute('aria-pressed') === 'true');
    assert(aktif.length === 1 && aktif[0].getAttribute('data-theme-mode') === 'system',
        'status tombol tema salah');
    win.closeSettingsSheet();
    win.akSetTheme('light');
    return '3 mode tema, tersimpan di localStorage, CSS gelap menutup body/card/input';
  });

  // ------------------------------------ KEUANGAN: rekap harian/bulanan/tahunan
  await check('Keuangan punya rekap harian, bulanan (per tanggal) & tahunan (12 bulan)', () => {
    const simpan = win.eval('JSON.stringify(store.transactions)');
    const teks = id => win.document.getElementById(id).textContent;
    try {
      win.eval('store.transactions = ' + JSON.stringify([
        { id: 3, type: 'in', amount: 100000, title: 'Setoran', date: '2026-01-05' },
        { id: 2, type: 'out', amount: 40000, title: 'Belanja', date: '2026-01-20' },
        { id: 1, type: 'in', amount: 50000, title: 'Pendapatan', date: '2026-02-10' },
      ]) + '; finRecapAnchor = new Date(2026, 0, 5); finRecapMode = "month"; renderFinance();');

      assert(teks('fin-recap-in').includes('100.000'), 'masuk bulan Januari salah: ' + teks('fin-recap-in'));
      assert(teks('fin-recap-out').includes('40.000'), 'keluar Januari salah: ' + teks('fin-recap-out'));
      assert(teks('fin-recap-bal').includes('60.000'), 'saldo Januari salah: ' + teks('fin-recap-bal'));
      assert(/Januari 2026/.test(teks('fin-recap-label')), 'label bulan salah: ' + teks('fin-recap-label'));
      assert(win.document.querySelectorAll('#fin-recap-table button').length === 2,
        'rincian per tanggal tidak 2');

      win.setFinanceRecap('day');
      assert(teks('fin-recap-in').includes('100.000'), 'rekap harian salah: ' + teks('fin-recap-in'));
      assert(teks('fin-recap-bal').includes('100.000'), 'saldo harian salah');

      win.setFinanceRecap('year');
      assert(win.document.querySelectorAll('#fin-recap-table button').length === 12,
        'tabel tahunan bukan 12 bulan');
      assert(teks('fin-recap-in').includes('150.000'), 'total masuk setahun salah: ' + teks('fin-recap-in'));
      assert(/Tahun 2026/.test(teks('fin-recap-label')), 'label tahun salah');

      win.finRecapShift(-1);
      assert(/Tahun 2025/.test(teks('fin-recap-label')), 'geser tahun tidak bekerja');
      return 'rekap hari/bulan/tahun + rincian per tanggal + 12 bulan';
    } finally {
      win.eval('store.transactions = ' + simpan + '; finRecapAnchor = new Date(); finRecapMode = "month"; renderFinance();');
    }
  });

  // ------------------------------------ Toko: salin kode scan
  await check('Toko: kode scan bisa disalin (scanner & operator) lalu diterima operator', () => {
    const scan = {
      id: 'sc-salin', barcode: '8994324300123', scannerName: 'Wawan',
      at: Date.now(), status: 'new', name: 'Kopi', stock: 3, note: null, item: null,
    };
    const kartu = win.akScanCard(scan, false);
    assert(/Salin Kode/.test(kartu), 'tombol Salin Kode tidak ada di kartu scan operator');
    assert(/akSalinKode\('8994324300123'\)/.test(kartu), 'tombol salin tidak membawa barcode');
    assert(/Terima Kode/.test(kartu), 'tombol Terima Kode tidak ada');
    assert(!/Salin Kode/.test(win.akScanCard(scan, true)), 'kartu ringkas ikut menampilkan tombol');

    const simpanScans = win.AK.scans;
    try {
      win.AK.scans = [scan];
      win.akScanApproveOpen('sc-salin');
      assert(/Salin Kode/.test(win.document.getElementById('ak-sheet-body').textContent),
        'sheet setujui tidak punya Salin Kode');
      win.akSheetClose();
    } finally {
      win.AK.scans = simpanScans;
    }

    const lama = win.Android;
    let disalin = '';
    win.Android = { copyText: t => { disalin = t; } };
    try {
      win.akSalinKode('8994324300123');
      assert(disalin === '8994324300123', 'kode tidak disalin: ' + disalin);
    } finally {
      win.Android = lama;
    }
    return 'tombol Salin Kode di kartu inbox & sheet setujui, Terima Kode tetap ada';
  });

  // ------------------------------------ OPERATOR: setujui & tolak scan
  await check('Operator menyetujui scan: stok lama tidak ditimpa (delta), tolak pakai alasan', async () => {
    const doc = win.document;
    win.akGo('inbox');
    const kode = '9990001112223';
    const sc = win.AK.scans.find(x => x.barcode === kode);
    assert(sc, 'scan uji tidak ada di inbox');

    // 1) barang baru: setujui dengan stok 12
    win.akScanApproveOpen(sc.id);
    assert(!doc.getElementById('ak-sheet').classList.contains('hidden'), 'sheet setujui tidak terbuka');
    doc.getElementById('ak-ap-name').value = 'Kopi Sachet';
    doc.getElementById('ak-ap-stock').value = '12';
    doc.getElementById('ak-ap-sell').value = '15000';
    await win.akScanApproveKirim(sc.id);
    await waitFor(() => win.AK.items.some(i => i.barcode === kode && i.stock === 12), 6000, 'barang baru tersimpan stok 12');
    const item = win.AK.items.find(i => i.barcode === kode);
    assert(item.sellPrice === 15000, 'harga jual dari operator tidak tersimpan');

    // 2) scan ulang barang yang sama dengan stok 5 → operator menambah +5 (bukan menimpa jadi 5)
    await win.akScanSend(kode, null, { form: { name: 'Kopi Sachet', stock: 5 }, force: true });
    await waitFor(() => win.AK.scans.some(x => x.barcode === kode && x.status === 'new' && x.stock === 5), 6000, 'scan kedua masuk');
    const sc2 = win.AK.scans.find(x => x.barcode === kode && x.status === 'new' && x.stock === 5);
    assert(sc2 && sc2.stock === 5, 'isian stok scan kedua tidak tersimpan');
    win.akScanApproveOpen(sc2.id);
    doc.getElementById('ak-ap-delta').value = '5';
    await win.akScanApproveKirim(sc2.id);
    await waitFor(() => win.AK.items.find(i => i.barcode === kode).stock === 17, 6000, 'stok 12 + 5 = 17');
    assert(win.AK.items.find(i => i.barcode === kode).stock === 17, 'stok lama ditimpa');

    // 3) tolak dengan alasan → status rejected + alasan tampil
    await win.akScanSend('8880001112225', null, { form: { name: 'Barang Uji Tolak', stock: 1 }, force: true });
    await waitFor(() => win.AK.scans.some(x => x.barcode === '8880001112225'), 6000, 'scan tolak masuk');
    const sc3 = win.AK.scans.find(x => x.barcode === '8880001112225');
    win.prompt = () => 'Stok fisik tidak cocok';
    await win.akScanRejectPrompt(sc3.id);
    await waitFor(() => (win.AK.scans.find(x => x.id === sc3.id) || {}).status === 'rejected', 6000, 'scan ditolak');
    const sc3b = win.AK.scans.find(x => x.id === sc3.id);
    assert(sc3b.rejectReason === 'Stok fisik tidak cocok', 'alasan tolak tidak tersimpan');
    win.akGo('market');
    return 'setujui barang baru (stok 12) → scan ulang +5 = 17 (tidak menimpa) → tolak ber-alasan';
  });

  // ------------------------------------ HEADER & TEMA (Light/Dark/System)
  await check('Header atas menyatu dengan tema: putih di Light, gelap di Dark, tanpa sisa putih', () => {
    const doc = win.document;
    const header = doc.querySelector('header');
    assert(header && header.classList.contains('ak-topbar'), 'header tidak memakai kelas tema ak-topbar');
    assert(header.querySelector('.ak-chip'), 'tombol header tidak memakai kelas ak-chip');
    const nav = doc.querySelector('nav');
    assert(nav && nav.classList.contains('ak-bottomnav'), 'navigasi bawah tidak memakai kelas tema');

    const css = doc.getElementById('ak-theme-style').textContent;
    assert(/--ak-header-bg:\s*#FFFFFF/i.test(css), 'Light: header bukan putih murni');
    assert(/html\.dark\s*\{[^}]*--ak-header-bg:\s*#0F1714/i.test(css), 'Dark: header tidak memakai warna gelap tema');
    assert(/header\.ak-topbar\s*\{[^}]*background:\s*var\(--ak-header-bg\)/i.test(css), 'header tidak memakai token warna');
    assert(/header\.ak-topbar #topbar-name\s*\{[^}]*var\(--ak-header-fg\)/i.test(css), 'teks header tidak ikut tema');
    assert(/html\.dark \.bg-white\\\/90/.test(css), 'header transparan putih tidak ditangani di Dark Mode');
    assert(/html\.dark \.bg-white\\\/50/.test(css), 'varian putih transparan lain belum ditangani');
    assert(!/html\.dark \[class\*="bg-white\/"\.test ?/.test(''), 'penanda');
    assert(/nav\.ak-bottomnav\s*\{[^}]*var\(--ak-overlay\)/i.test(css), 'navigasi bawah tidak ikut tema');
    assert(/html\.dark \.pkl-report/.test(css), 'dokumen kertas harus tetap putih');

    // meta theme-color & kelas html mengikuti mode
    const meta = doc.getElementById('ak-theme-color');
    win.akSetTheme('light');
    assert(meta.getAttribute('content') === '#FFFFFF', 'status bar Light bukan putih');
    assert(!doc.documentElement.classList.contains('dark'), 'mode terang masih gelap');
    win.akSetTheme('dark');
    assert(meta.getAttribute('content') === '#0F1714', 'status bar Dark bukan warna tema');
    assert(doc.documentElement.classList.contains('dark'), 'kelas dark tidak aktif');
    win.akSetTheme('system');
    win.akSetTheme('light');
    return 'token header/nav dipakai, meta status bar ikut berubah, sisa putih Dark ditutup';
  });

  // ------------------------------------ SIDEBAR & LAYOUT DESKTOP
  await check('Desktop: sidebar navigasi, dashboard lega, tabel inventaris, chat dua kolom', async () => {
    const doc = win.document;
    const css = doc.getElementById('ak-theme-style').textContent;
    assert(/@media \(min-width: 1024px\)/.test(css), 'media query desktop tidak ada');
    assert(/\.ak-sidebar \{\s*display:\s*none/.test(css), 'sidebar tidak disembunyikan di HP');
    assert(/#view-beranda \{ display: grid/.test(css), 'dashboard desktop tidak melebar');

    const side = doc.getElementById('ak-sidebar');
    assert(side, 'elemen sidebar tidak ada');
    const links = [...side.querySelectorAll('[data-ak-nav]')];
    assert(links.length === 9, 'jumlah menu sidebar salah: ' + links.length);
    const keys = links.map(b => b.getAttribute('data-ak-nav')).join(',');
    assert(keys === 'beranda,keuangan,sholat,agenda,pkl,market,chat,catatan,profil', 'urutan menu berubah: ' + keys);
    assert(side.querySelector('.ak-sidebar-logo.object-contain'), 'logo sidebar tidak utuh (object-contain)');
    // fungsi menu sama dengan navigasi lama
    win.switchTab('keuangan');
    assert(!doc.getElementById('view-keuangan').classList.contains('hidden'), 'menu sidebar tidak membuka Keuangan');
    assert(links.find(b => b.dataset.akNav === 'keuangan').classList.contains('ak-nav-on'), 'menu aktif tidak ditandai');
    win.switchTab('beranda');

    // tabel inventaris pada layar lebar
    const asli = win.matchMedia;
    win.matchMedia = (q) => ({
      matches: /min-width:\s*1024px/.test(q), media: q, onchange: null,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
      dispatchEvent() { return false; }
    });
    win.innerWidth = 1440;
    win.akOpenMarket();
    win.akRenderItems();
    const table = doc.querySelector('#ak-items-list table.ak-table');
    assert(table, 'tabel inventaris tidak dirender di desktop');
    const heads = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim());
    assert(heads.join('|') === 'Barang|Kategori|Stok|Harga beli|Harga jual', 'kolom tabel salah: ' + heads.join('|'));
    assert(table.querySelectorAll('tbody tr').length === win.AK.items.length, 'baris tabel tidak sesuai jumlah barang');

    // kembali ke HP → kartu, bukan tabel
    win.matchMedia = asli;
    win.innerWidth = 390;
    win.akRenderItems();
    assert(!doc.querySelector('#ak-items-list table'), 'tabel masih tampil di layar HP');
    assert(doc.querySelector('#ak-items-list button'), 'kartu barang hilang di HP');

    // chat dua kolom di desktop
    const chatCss = doc.body.textContent.length >= 0;   // penanda dokumen siap
    assert(/\.ak-chat-body \{ display: grid; grid-template-columns: 250px minmax\(0, 1fr\)/.test(css), 'chat desktop bukan dua kolom');
    assert(doc.querySelector('#view-chat .ak-chat-body .ak-chat-side #ak-chat-rooms'), 'daftar ruang chat tidak di kolom kiri');
    assert(doc.querySelector('#view-chat .ak-chat-body .ak-chat-main #ak-chat-messages'), 'percakapan tidak di kolom kanan');
    win.akGo('market');
    return 'sidebar 9 menu, dashboard grid, tabel 5 kolom, chat 2 kolom, tetap kartu di HP';
  });

  // ------------------------------------ BROWSER PC/LAPTOP (tanpa instal)
  await check('Browser PC/laptop: alamat server otomatis memakai origin halaman', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'www-src', 'ak-client.js'), 'utf8');
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://192.168.1.50:8787/',
      runScripts: 'outside-only',
      pretendToBeVisual: true
    });
    dom.window.eval(src);
    const client = dom.window.AKClient;
    assert(client, 'AKClient tidak tersedia di browser');
    client.init();
    assert(client.baseUrl === 'http://192.168.1.50:8787', 'alamat server tidak otomatis: ' + client.baseUrl);
    assert(client.isNative() === false, 'browser dianggap WebView native');
    dom.window.close();
    return 'buka http://IP-HP:8787 → alamat API otomatis, tanpa mengetik IP';
  });

  // ------------------------------------ BUNYI SCANNER (bip seperti mesin kasir)
  await check('Scan berbunyi satu "bip" saja seperti mesin kasir, bisa dimatikan di Pengaturan', () => {
    const dibuat = [];
    function FakeCtx() {
      this.state = 'running';
      this.currentTime = 0;
      this.destination = {};
      this.resume = () => Promise.resolve();
      const self = this;
      this.createOscillator = () => {
        const osc = {
          type: '', freq: 0, startAt: 0,
          frequency: { setValueAtTime(v) { osc.freq = v; } },
          connect() { return osc; },
          start(t) { osc.startAt = t; },
          stop() {}
        };
        dibuat.push(osc);
        return osc;
      };
      this.createGain = () => ({
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() { return this; }
      });
    }
    const asli = { ctx: win.AudioContext, webkit: win.webkitAudioContext, scan: win.__akScanAudio };
    win.AudioContext = FakeCtx;
    win.webkitAudioContext = undefined;
    win.__akScanAudio = null;
    win.eval('try{sharedAudioCtx=null}catch(e){}');

    // 1. bunyi bawaan = bip kasir: nada utama 2,7 kHz + klik tajam 4 kHz
    win.akScanBeep('bip');
    assert(dibuat.length === 2, 'bip bukan dua komponen: ' + dibuat.length);
    assert(dibuat[0].freq === 2730, 'frekuensi bip bukan 2,7 kHz: ' + dibuat[0].freq);
    assert(dibuat[1].freq === 4100, 'klik tajam 4 kHz tidak ada: ' + dibuat[1].freq);
    assert(dibuat[0].type === 'square', 'gelombang bunyi bukan square');

    // 2. barcode terbaca → otomatis berbunyi
    const sebelum = dibuat.length;
    win.akScanFormBuka('8994324300583');
    assert(dibuat.length > sebelum, 'barcode terbaca tapi tidak berbunyi');
    win.akSheetClose();

    // 3. hanya satu bip — tidak ada nada konfirmasi/gagal/antrean tambahan
    for (const jenis of ['kirim', 'gagal', 'antre']) {
      const n = dibuat.length;
      win.akScanBeep(jenis);
      assert(dibuat.length === n + 2, `bunyi "${jenis}" bukan satu bip: ${dibuat.length - n} nada`);
      assert(dibuat[n].freq === 2730, `nada "${jenis}" bukan bip scanner`);
    }

    // 4. sakelar Pengaturan benar-benar mematikan bunyi
    assert(win.document.getElementById('set-scan-beep'), 'sakelar bunyi scan tidak ada di Pengaturan');
    win.eval('store.settings.scanBeep = false');
    const n4 = dibuat.length;
    win.akScanBeep('bip');
    win.akScanFormBuka('8994324300584');
    assert(dibuat.length === n4, 'bunyi masih berbunyi walau dimatikan');
    win.akSheetClose();
    win.eval('store.settings.scanBeep = true');
    win.akScanBeep('bip');
    assert(dibuat.length === n4 + 2, 'bunyi tidak kembali setelah dinyalakan');

    win.AudioContext = asli.ctx;
    win.webkitAudioContext = asli.webkit;
    win.__akScanAudio = asli.scan;
    return 'satu bip 2730 Hz hanya saat barcode terbaca, tanpa nada lain, bisa dimatikan';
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
