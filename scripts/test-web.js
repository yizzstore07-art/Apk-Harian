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

  await check('Navigasi switchTab() untuk 7 tab berfungsi', () => {
    const out = [];
    for (const tab of ['agenda', 'pkl', 'catatan', 'sholat', 'beranda', 'keuangan', 'profil']) {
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
    ev(`store.profile.photo = null; renderProfile();`);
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

  await check('Tidak ada fitur yang butuh internet (URL jaringan/GPS dihapus)', () => {
    // komentar (HTML & baris //) dibuang dulu: dokumentasi boleh menyebut nama API yang dihapus
    const html3 = fs.readFileSync(htmlPath, 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '')
      .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    const urls = html3.match(/https?:\/\/[^"'\s)]+/g) || [];
    const external = urls.filter((u) => !/^https?:\/\/www\.w3\.org/.test(u));
    assert(external.length === 0, 'masih ada URL jaringan: ' + external.slice(0, 3).join(', '));
    // fetch() hanya boleh dipakai untuk membaca berkas suara lokal (res/raw/adzan.mp3),
    // tidak untuk API jaringan. Semua pemanggilan fetch harus menunjuk aset lokal.
    const fetchCalls = html3.match(/fetch\([^)]*\)/g) || [];
    const remoteFetch = fetchCalls.filter((c) => /https?:|\/\//.test(c));
    assert(remoteFetch.length === 0, 'masih ada fetch() ke jaringan: ' + remoteFetch.slice(0, 2).join(', '));
    assert(!/navigator\.geolocation/.test(html3), 'masih ada GPS');
    assert(!/aladhan|nominatim|openstreetmap|islamcan|qurancentral/.test(html3), 'masih ada API/streaming daring');
    assert(typeof win.detectGpsLocation === 'undefined', 'fungsi GPS masih ada');
    assert(!win.document.getElementById('btn-gps-detect'), 'tombol GPS masih ada');
    return `0 URL jaringan, 0 fetch jaringan (${fetchCalls.length} fetch lokal), 0 GPS`;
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
