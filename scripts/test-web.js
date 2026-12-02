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
    results.push({ ok: false, name, detail: e.message });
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

  await check('Navigasi switchTab() untuk 5 tab berfungsi', () => {
    const out = [];
    for (const tab of ['agenda', 'sholat', 'beranda', 'keuangan', 'profil']) {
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

  await check('Persistence: API key Gemini disimpan di localStorage terpisah', () => {
    ev("localStorage.setItem('amanahku_gemini_key_v1','kunci-uji-123')");
    ev('loadStore()');
    assert(ev('store.settings.geminiKey') === 'kunci-uji-123', 'kunci tidak terbaca ulang');
    return 'key tersimpan & terbaca ulang';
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
    assert(w2.eval('store.settings.geminiKey') === 'kunci-uji-123', 'kunci Gemini hilang');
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
