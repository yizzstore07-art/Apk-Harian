/* =====================================================================
 * AMANAHKU TEAM — modul Toko / Scanner / Scan Inbox / Chat / Anggota.
 *
 * Menggantikan modul lama (3 user tanpa password + sinkronisasi ntfy.sh)
 * dengan server lokal sungguhan (HTTP + WebSocket + SQLite):
 *   - HP Operator menjalankan server (native LocalServer.java)
 *   - HP Scanner terhubung lewat Wi-Fi/hotspot yang sama
 *   - semua data di server, bukan di localStorage
 *
 * Fungsi di bawah dipanggil dari HTML (onclick) dan dari window.onload
 * milik index.html (akStartSync/akRenderAll/akPoll).
 * ===================================================================== */

var AK_ROLE_LABEL = { OWNER: 'Owner', OPERATOR: 'Operator', SCANNER: 'Scanner' };

var AK = {
    started: false,
    ready: false,
    booting: false,
    discovering: false,
    discoverTimer: null,
    discoverTriedAt: 0,
    discovered: [],
    localPort: 0,
    client: null,
    server: null,
    user: null,
    workspace: null,
    members: [],
    items: [],
    scans: [],
    stock: [],
    activity: [],
    invites: [],
    rooms: [],
    messages: [],
    online: {},
    activeRoom: null,
    itemDetail: null,
    storeTab: 'items',
    inboxFilter: 'new',
    pendingItems: [],
    cam: { stream: null, timer: 0, mode: '', last: '', lastAt: 0, detector: null },
    seenBarcode: {},
    chatUnread: 0,
    syncing: false
};

/* ------------------------------------------------------------- utilitas */
function akEsc(value) {
    return String(value === null || value === undefined ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function akMoney(n) {
    const v = Number(n || 0);
    try { return 'Rp ' + v.toLocaleString('id-ID'); } catch (e) { return 'Rp ' + v; }
}

function akClock(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    try {
        return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return d.toTimeString().slice(0, 5); }
}

function akAgo(ts) {
    if (!ts) return '—';
    const diff = Date.now() - ts;
    if (diff < 45000) return 'baru saja';
    if (diff < 3600000) return Math.round(diff / 60000) + ' menit lalu';
    if (diff < 86400000) return Math.round(diff / 3600000) + ' jam lalu';
    const d = new Date(ts);
    try { return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }) + ' ' + akClock(ts); } catch (e) { return akClock(ts); }
}

function akInitials(name) {
    const parts = String(name || '').trim().split(/\s+/).slice(0, 2);
    return parts.map(p => (p[0] || '').toUpperCase()).join('') || '?';
}

function akRoleLabel(role) { return AK_ROLE_LABEL[role] || role || '-'; }

function akIsOperatorRole(role) { return role === 'OWNER' || role === 'OPERATOR'; }
function akIsOperator() { return !!(AK.user && akIsOperatorRole(AK.user.role)); }
function akIsOwner() { return !!(AK.user && AK.user.role === 'OWNER'); }

function akEl(id) { return document.getElementById(id); }
function akShow(id, on) {
    const el = akEl(id);
    if (!el) return;
    if (on) el.classList.remove('hidden'); else el.classList.add('hidden');
}

function akNotify(message) {
    if (typeof document === 'undefined' || !document) return;      // halaman sudah ditutup
    if (typeof notify === 'function') { notify(message); return; }
    try { alert(message); } catch (e) {}
}

function akLocalNotify(title, body) {
    try {
        if (window.Android && window.Android.showNotification) {
            window.Android.showNotification(String(title), String(body));
            return;
        }
    } catch (e) {}
    try {
        if (typeof sendSystemNotification === 'function') {
            sendSystemNotification(title, body);
            return;
        }
    } catch (e) {}
    try {
        if (window.Notification && Notification.permission === 'granted') {
            new Notification(title, { body: String(body) });
        }
    } catch (e) {}
}

/** Kompatibilitas dengan kode lama index.html (laporan bug & label role). */
function akUser() {
    if (!AK.user) return null;
    return { id: AK.user.id, nama: AK.user.name, peran: AK.user.role };
}

/* ------------------------------------------------------------ navigasi */
function akGo(view) {
    // Sidebar desktop mengikuti layar yang dibuka (tanpa mengubah fungsi navigasi HP).
    const navKey = { market: 'market', chat: 'chat', team: 'market', members: 'market', inbox: 'market', item: 'market', security: 'profil', login: 'profil' }[view];
    if (navKey && typeof window.akSidebarActive === 'function') window.akSidebarActive(navKey);
    if (typeof switchTab === 'function') {
        switchTab(view);
    } else {
        document.querySelectorAll('.view-section').forEach(el => el.classList.add('hidden'));
        const el = akEl('view-' + view);
        if (el) el.classList.remove('hidden');
    }
    AK.cam.mode && view !== 'scan' && akScanCamera(false);
    // Scanner produk dan scanner QR pairing adalah dua mode terpisah.
    if (view === 'scan') {
        AK.cam.mode = 'product';
        setTimeout(() => { if (!AK.cam.stream) akScanCamera(true); }, 350);
    } else if (view !== 'login' && AK.cam.mode === 'pair') {
        AK.cam.mode = 'product';
    }
    if (view === 'market') akRenderAll();
    if (view === 'chat') { akRenderChat(); akMarkRead(); }
    if (view === 'team') akRenderTeam();
    if (view === 'members') akLoadMembersPage();
    if (view === 'security') { akLoadDevices(); akLoadSessions(); }
    if (view === 'inbox') akRenderInboxPage();
    if (view === 'scan') akRenderMyScans();
}

function akOpenMarket() { akGo('market'); }
function akOpenChat() { akGo('chat'); }
function akOpenScan() { akGo('scan'); }
function akCloseScan() { akScanCamera(false); akGo('market'); }
function akBukaTerimaKode() { akGo('inbox'); }

/* --------------------------------------------------------- awal mula */
function akStartSync() {
    if (AK.started) return;
    AK.started = true;
    AK.client = window.AKClient;
    if (!AK.client) { console.error('AKClient belum dimuat'); return; }
    AK.client.init();
    if (AK.client.isNative() && !AK.client.baseUrl) AK.client.baseUrl = 'http://127.0.0.1:8787';
    if (!AK.client.baseUrl && /^https?:/.test(location.protocol)) AK.client.setBaseUrl(location.origin);
    akBindClient();
    akBoot();
}

function akBindClient() {
    if (AK.bound) return;
    AK.bound = true;
    AK.client.on('change', () => { akRenderAll(); akRenderTeam(); });
    AK.client.on('event', akOnEvent);
    AK.client.on('presence', msg => {
        AK.online = {};
        (msg.online || []).forEach(u => { AK.online[u.userId] = u; });
        akRenderTeam();
        akRenderChat();
        if (AK.user) akRenderMembersList();
    });
    AK.client.on('queued', () => akRenderAll());
    AK.client.on('flushed', info => {
        if (info && info.sent) {
            akNotify(info.sent + ' data tertunda terkirim');
            akLoadData();
        }
    });
    AK.client.on('_message', msg => akOnMessageEvent(msg));
    AK.client.on('_read', msg => {
        if (msg && msg.roomId && msg.roomId === AK.activeRoom) akFetchMessages(msg.roomId);
        akLoadRooms();
    });
    AK.client.on('_scan', () => akLoadData());
    AK.client.on('_scan.status', () => akLoadData());
    AK.client.on('_item', () => akLoadData());
    AK.client.on('_stock', () => akLoadData());
    AK.client.on('_members', () => { akLoadMembers(); akRenderTeam(); });
    AK.client.on('_rooms', () => akLoadRooms());
    AK.client.on('_reload', () => akLoadData());
}

async function akBoot() {
    if (AK.booting) return;
    AK.booting = true;
    try {
        await akBootInti();
    } finally {
        AK.booting = false;
    }
}

async function akBootInti() {
    akRenderAll();
    const st = await AK.client.health();
    AK.server = st;
    if (!st) {
        AK.client._setState('offline', 'Server tidak ditemukan');
        akShowLoginMode('offline');
        akRenderAll();
        // OTOMATIS: cari server di Wi-Fi/hotspot ini, lalu sambung sendiri.
        // Dibatasi sekali per 5 detik agar tidak berputar saat server memang mati.
        if (akServerPlugin()) {
            if (Date.now() - (AK.discoverTriedAt || 0) > 5000) {
                AK.discoverTriedAt = Date.now();
                akCariServerOtomatis({ silent: true, timeout: 1500 });
            }
            akJadwalkanCariServer();
        }
        return;
    }
    akStopCariServer();
    if (!st.setup) {
        akShowLoginMode('setup');
        akRenderLoginInfo();
        akRenderAll();
        return;
    }
    if (AK.client.token) {
        const me = await AK.client.request('GET', '/api/me');
        if (me.status === 200 && me.json && me.json.user) {
            AK.user = me.json.user;
            AK.workspace = me.json.workspace;
            AK.ready = true;
            akAfterLogin();
            return;
        }
        if (me.status === 401 || me.status === 403) {
            // Sesi benar-benar dicabut/kedaluwarsa → minta login lagi.
            AK.client.clearSession();
        } else {
            // Gangguan jaringan / server lambat: JANGAN buang sesi (dulu pengguna
            // terpaksa login ulang setiap kali). Pakai data terakhir & coba lagi.
            AK.user = AK.client.user;
            AK.workspace = AK.client.workspace;
            if (AK.user) {
                AK.ready = true;
                akAfterLogin();
                akNotify('Menyambung ulang ke server…');
                setTimeout(() => akBoot(), 4000);
                return;
            }
        }
    }
    akShowLoginMode('login');
    akRenderLoginInfo();
    akRenderAll();
}

function akAfterLogin() {
    if (!AK.user) return;
    AK.ready = true;
    akMulaiPolling();
    akJamAlarm();
    akMintaIzinNotifikasi();
    // HP Owner menjadi server utama: nyalakan port LAN otomatis di APK (cari port kosong sendiri).
    if (AK.user.role === 'OWNER' && akServerPlugin()) {
        akStartLocalServer(true).then(status => { if (status) AK.serverStatus = status; });
        akAnnounceServer();
    }
    AK.client.connect();
    akGo('market');
    akLoadData();
    if (AK.user.mustChange) {
        akGo('login');
        akShow('ak-form-mustchange', true);
        akNotify('Ganti password sementara dulu');
    }
}

/*
 * ------------------------------------------------------------ jaring pengaman
 * WebSocket bisa mati diam-diam di WebView HP tertentu (layar mati, pindah app,
 * penghemat baterai). Dulu akibatnya: Scan Inbox operator & chat hanya berubah
 * setelah aplikasi ditutup-buka. Sekarang data disegarkan sendiri tiap 4 detik
 * selama layar aktif, jadi terasa realtime walau push tidak sampai.
 */
function akPollAktif() {
    if (typeof document === 'undefined') return true;
    if (document.visibilityState === 'hidden') return false;
    const aktif = document.activeElement;
    if (aktif && /^(INPUT|TEXTAREA|SELECT)$/.test(aktif.tagName)) return false;   // jangan ganggu saat mengetik
    const sheet = akEl('ak-sheet');
    if (sheet && !sheet.classList.contains('hidden')) return false;               // jangan tutup isian
    return true;
}

async function akPollTick() {
    if (!AK.user || !AK.ready || AK.polling) return;
    if (!akPollAktif()) return;
    AK.polling = true;
    try {
        const chatTampil = !akEl('view-chat').classList.contains('hidden');
        const jobs = [akLoadScans()];
        if (chatTampil) {
            jobs.push(akLoadRooms());
            if (AK.activeRoom) jobs.push(akFetchMessages(AK.activeRoom));
        }
        if (akIsOperator()) jobs.push(akLoadItems());
        await Promise.all(jobs.map(p => p.catch(() => {})));
        akRenderAll();
        if (!akEl('view-inbox').classList.contains('hidden')) akRenderInboxPage();
        if (chatTampil) akRenderChat();
        if (!akEl('view-market').classList.contains('hidden')) akRenderAll();
    } catch (e) {
        /* diabaikan: percobaan berikutnya 4 detik lagi */
    } finally {
        AK.polling = false;
    }
}

function akMulaiPolling() {
    if (AK.pollTimer) return;
    AK.pollTimer = setInterval(akPollTick, 4000);
    // Saat aplikasi kembali ke depan: sambung ulang realtime + ambil data terbaru.
    if (!AK.resumeBound && typeof document !== 'undefined') {
        AK.resumeBound = true;
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && AK.user) {
                try { AK.client.resume(); } catch (e) {}
                akPollTick();
            }
        });
        window.addEventListener('focus', () => { if (AK.user) { try { AK.client.resume(); } catch (e) {} } });
    }
}

/*
 * Alarm/adzan: tampilkan panel "Matikan" di dalam aplikasi setiap kali alarm berbunyi,
 * sehingga pengguna tidak bergantung pada notifikasi sistem (bisa diblokir OEM).
 */
function akJamAlarm() {
    if (AK.alarmTimer || !window.Android || !window.Android.isAlarmRinging) return;
    AK.alarmTimer = setInterval(() => {
        let bunyi = false;
        try { bunyi = !!window.Android.isAlarmRinging(); } catch (e) { bunyi = false; }
        akAlarmBar(bunyi);
    }, 2500);
}

function akAlarmBar(tampil) {
    let bar = akEl('ak-alarm-bar');
    if (!tampil) { if (bar) bar.remove(); return; }
    if (bar) return;
    bar = document.createElement('div');
    bar.id = 'ak-alarm-bar';
    bar.className = 'fixed left-3 right-3 bottom-24 z-[60] rounded-2xl bg-emerald-700 text-white shadow-2xl p-3';
    bar.innerHTML = '<div class="flex items-center gap-3">' +
        '<div class="min-w-0 flex-1">' +
        '<p class="text-[10px] font-bold uppercase tracking-wider text-emerald-200">Alarm berbunyi</p>' +
        '<p class="text-sm font-extrabold">Adzan / pengingat sedang berbunyi</p>' +
        '<p class="text-[10px] text-emerald-100">Tekan Matikan untuk menghentikan suara.</p>' +
        '</div>' +
        '<button type="button" class="shrink-0 px-4 py-3 rounded-xl bg-white text-emerald-800 text-xs font-extrabold tap-scale">Matikan</button>' +
        '</div>';
    bar.querySelector('button').addEventListener('click', () => {
        try { window.Android.stopAlarm(); } catch (e) {}
        akAlarmBar(false);
    });
    document.body.appendChild(bar);
}

/* Android 13+ memblokir notifikasi sampai izin diberikan — minta sekali, jelas. */
function akMintaIzinNotifikasi() {
    if (!window.Android || !window.Android.hasNotificationPermission) return;
    let sudah = false;
    try { sudah = localStorage.getItem('amanahku.notif.v1') === '1'; } catch (e) {}
    let punya = true;
    try { punya = !!window.Android.hasNotificationPermission(); } catch (e) { punya = true; }
    if (punya || sudah) return;
    try { localStorage.setItem('amanahku.notif.v1', '1'); } catch (e) {}
    setTimeout(() => {
        try { window.Android.requestNotificationPermission(); } catch (e) {}
        akNotify('Izinkan notifikasi agar alarm adzan bisa dimatikan dari layar kunci');
    }, 1500);
}

function akShowLoginMode(mode) {
    akShow('ak-form-setup', mode === 'setup');
    akShow('ak-form-login', mode !== 'setup');
    akShow('ak-form-join', mode !== 'setup');
    // Penjelasan siapa yang membuat akun (Owner/Operator/Scanner) — tampil sebelum login.
    akShow('ak-onboard', mode !== 'setup');
    if (mode === 'offline') {
        const err = akEl('ak-login-error');
        if (err) {
            err.textContent = 'Server tidak ditemukan. Nyalakan server di HP Operator, lalu sambungkan HP ini ke Wi-Fi/hotspot yang sama.';
            err.classList.remove('hidden');
        }
    }
}

function akRenderLoginInfo() {
    akShow('ak-discover-row', !!akServerPlugin());
    const url = akEl('ak-login-server-url');
    const state = akEl('ak-login-server-state');
    if (url) url.textContent = AK.client.baseUrl || 'belum diatur';
    if (state) {
        if (AK.server) {
            state.textContent = AK.server.setup
                ? (AK.server.workspaceName + ' · ' + AK.server.room + ' · ' + (AK.server.online || 0) + ' online')
                : 'Server siap — belum ada akun (buat workspace baru)';
            state.className = 'text-[11px] text-emerald-600 font-semibold mt-0.5';
        } else {
            state.textContent = 'Tidak dapat terhubung';
            state.className = 'text-[11px] text-rose-600 font-semibold mt-0.5';
        }
    }
}

function akUbahAlamatServer() {
    const current = AK.client.baseUrl || '';
    const value = prompt('Alamat server (contoh: http://192.168.1.5:8787)\nDi HP Operator biasanya http://127.0.0.1:8787', current);
    if (value === null) return;
    AK.client.setBaseUrl(value.trim());
    akBoot();
}

/* --------------------------------------------------------------- login */
async function akLogin(event) {
    if (event) event.preventDefault();
    const username = (akEl('ak-login-username').value || '').trim().toLowerCase();
    const password = akEl('ak-login-password').value || '';
    const err = akEl('ak-login-error');
    err.classList.add('hidden');
    if (!username || !password) {
        err.textContent = 'Username dan password wajib diisi.';
        err.classList.remove('hidden');
        return;
    }
    akLoading(true);
    try {
        if (akServerPlugin() && !AK.server) await akCariServerOtomatis({ silent: true, timeout: 2000 });
        const r = await akKirimPenting('POST', '/api/auth/login', {
            username, password, deviceName: AK.client.deviceLabel(), platform: AK.client.isNative() ? 'android' : 'web'
        });
        if (r.status !== 200) {
            err.textContent = akPesanGalat(r, 'Gagal masuk');
            err.classList.remove('hidden');
            return;
        }
        AK.client.setSession(r.json);
        AK.user = r.json.user;
        AK.workspace = r.json.workspace;
        akEl('ak-login-password').value = '';
        akAfterLogin();
        akNotify('Masuk sebagai ' + AK.user.name);
    } catch (e) {
        err.textContent = 'Tidak bisa menghubungi server: ' + (e.message || e);
        err.classList.remove('hidden');
    } finally {
        akLoading(false);
    }
}

/*
 * Bila server berjalan di HP ini juga, coba alamat 127.0.0.1 — tidak lewat Wi-Fi,
 * jadi bebas dari masalah hotspot/router (penyebab "Gagal membuat workspace").
 */
async function akAlamatLocalhost() {
    const plugin = akServerPlugin();
    if (!plugin || !plugin.status) return '';
    try {
        const st = await plugin.status();
        if (st && st.running) return 'http://127.0.0.1:' + (st.port || AK.localPort || 8787);
    } catch (e) {}
    return '';
}

/** Kirim permintaan; bila gagal di jalur jaringan (status 0), ulangi lewat 127.0.0.1. */
async function akKirimPenting(method, path, body) {
    let r = await AK.client.request(method, path, body);
    if (r && r.status !== 0) return r;
    const lokal = await akAlamatLocalhost();
    if (lokal && lokal !== AK.client.baseUrl) {
        const r2 = await AK.client.request(method, path, body, { baseUrl: lokal });
        if (r2 && r2.status !== 0) return r2;
    }
    return r;
}

function akPesanGalat(r, awalan) {
    const kode = r && r.status ? 'HTTP ' + r.status : 'server tidak menjawab (jaringan/timeout)';
    const pesan = r && r.json && r.json.message ? r.json.message
        : (r && r.json && r.json.error ? r.json.error : '');
    return awalan + ' — ' + kode + (pesan ? ': ' + pesan : '') +
        (r && r.status === 0 ? '. Periksa alamat di atas / sambungan Wi-Fi, lalu coba lagi.' : '');
}

async function akCekServerUlang() {
    const info = akEl('ak-login-server-state');
    if (info) info.textContent = 'Memeriksa server…';
    AK.server = null;
    await akBoot();
    akNotify('Status server diperbarui');
}

async function akSetupServer(event) {
    if (event) event.preventDefault();
    const err = akEl('ak-setup-error');
    err.classList.add('hidden');
    const payload = {
        workspaceName: (akEl('ak-setup-ws').value || '').trim(),
        name: (akEl('ak-setup-name').value || '').trim(),
        username: (akEl('ak-setup-username').value || '').trim().toLowerCase(),
        password: akEl('ak-setup-password').value || '',
        deviceName: AK.client.deviceLabel(),
        platform: AK.client.isNative() ? 'android' : 'web'
    };
    if (!payload.workspaceName || !payload.name || !payload.username || !payload.password) {
        err.textContent = 'Semua kolom wajib diisi.';
        err.classList.remove('hidden');
        return;
    }
    akLoading(true);
    try {
        const r = await akKirimPenting('POST', '/api/setup', payload);
        if (r.status !== 200) {
            if (r.status === 409 || (r.json && r.json.error === 'already_setup')) {
                err.textContent = 'Server ini ternyata sudah punya akun. Silakan masuk dengan username & password Anda.';
                err.classList.remove('hidden');
                akShowLoginMode('login');
                AK.server = null;
                akBoot();
                return;
            }
            err.textContent = akPesanGalat(r, 'Gagal membuat workspace');
            err.classList.remove('hidden');
            return;
        }
        AK.client.setSession(r.json);
        AK.user = r.json.user;
        AK.workspace = r.json.workspace;
        akSimpanPinRuang(r.json.pair.room, r.json.pair.pin);
        akAfterLogin();
        akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">Workspace siap</h3>' +
            '<p class="text-xs text-zinc-500 mb-3">Catat Room ID &amp; PIN ini. PIN hanya ditampilkan sekali (bisa dibuat ulang di Pengaturan Keamanan).</p>' +
            '<div class="rounded-2xl bg-zinc-900 text-white p-4 space-y-2">' +
            '<div><p class="text-[10px] uppercase font-bold tracking-wider text-zinc-400">Room ID</p><p class="text-xl font-extrabold tracking-widest">' + akEsc(r.json.pair.room) + '</p></div>' +
            '<div><p class="text-[10px] uppercase font-bold tracking-wider text-zinc-400">PIN</p><p class="text-xl font-extrabold tracking-[0.3em]">' + akEsc(r.json.pair.pin) + '</p></div>' +
            '</div>' +
            '<button onclick="akSheetClose();akShowPairQr()" class="mt-3 w-full py-3 rounded-xl bg-emerald-600 text-white text-xs font-bold tap-scale">Tampilkan QR Pairing</button>');
    } catch (e) {
        err.textContent = 'Gagal: ' + (e.message || e);
        err.classList.remove('hidden');
    } finally {
        akLoading(false);
    }
}

async function akJoinWorkspace(event) {
    if (event) event.preventDefault();
    const err = akEl('ak-join-error');
    err.classList.add('hidden');
    const payload = {
        room: (akEl('ak-join-room').value || '').trim().toUpperCase(),
        pin: (akEl('ak-join-pin').value || '').trim(),
        invite: (akEl('ak-join-invite').value || '').trim().toUpperCase(),
        name: (akEl('ak-join-name').value || '').trim(),
        username: (akEl('ak-join-username').value || '').trim().toLowerCase(),
        password: akEl('ak-join-password').value || '',
        deviceName: AK.client.deviceLabel(),
        platform: AK.client.isNative() ? 'android' : 'web'
    };
    if (!payload.room || !payload.pin || !payload.invite || !payload.name || !payload.username || !payload.password) {
        err.textContent = 'Lengkapi Room ID, PIN, kode undangan, nama, username, dan password.';
        err.classList.remove('hidden');
        return;
    }
    akLoading(true);
    try {
        // Bila belum tersambung dan HP ini APK, cari server dulu (tanpa mengetik IP).
        if (akServerPlugin() && !AK.server) await akCariServerOtomatis({ silent: true, timeout: 2000 });
        const r = await AK.client.request('POST', '/api/pair/join', payload);
        if (r.status !== 200) {
            err.textContent = (r.json && r.json.message) || 'Tidak bisa bergabung.';
            err.classList.remove('hidden');
            return;
        }
        AK.client.setSession(r.json);
        AK.user = r.json.user;
        AK.workspace = r.json.workspace;
        akSimpanPinRuang(payload.room, payload.pin);
        akAfterLogin();
        akNotify('Bergabung ke ' + r.json.workspace.name);
    } catch (e) {
        err.textContent = 'Gagal: ' + (e.message || e);
        err.classList.remove('hidden');
    } finally {
        akLoading(false);
    }
}

async function akLogout() {
    if (!confirm('Keluar dari akun ini? Perangkat ini akan dicabut aksesnya.')) return;
    try { await AK.client.request('POST', '/api/auth/logout'); } catch (e) {}
    AK.client.clearSession();
    AK.user = null;
    AK.workspace = null;
    AK.ready = false;
    AK.messages = [];
    AK.activeRoom = null;
    akScanCamera(false);
    akShow('ak-form-mustchange', false);
    akShowLoginMode('login');
    akRenderAll();
    akGo('login');
    akNotify('Sudah keluar');
}

async function akChangePassword(event, mustChange) {
    if (event) event.preventDefault();
    const current = mustChange ? akEl('ak-mc-current').value : akEl('ak-pw-current').value;
    const next = mustChange ? akEl('ak-mc-next').value : akEl('ak-pw-next').value;
    const r = await AK.client.request('POST', '/api/auth/password', { current, next });
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal mengganti password'); return; }
    akShow('ak-form-mustchange', false);
    if (akEl('ak-pw-current')) akEl('ak-pw-current').value = '';
    if (akEl('ak-pw-next')) akEl('ak-pw-next').value = '';
    AK.user.mustChange = false;
    akNotify('Password berhasil diganti');
    akGo('market');
}

/* --------------------------------------------------------- muat data */
// Desktop ↔ HP: susunan tabel/kartu & sidebar menyesuaikan tanpa memuat ulang aplikasi.
(function () {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    let t = 0;
    window.addEventListener('resize', function () {
        clearTimeout(t);
        t = setTimeout(function () {
            try { if (typeof akRenderItems === 'function') akRenderItems(); } catch (e) {}
        }, 180);
    });
})();

async function akLoadData() {
    if (!AK.user || AK.syncing) return;
    AK.syncing = true;
    try {
        const jobs = [
            akLoadMembers(), akLoadRooms(), akLoadItems(), akLoadScans()
        ];
        if (akIsOperator()) jobs.push(akLoadStock(), akLoadActivity(), akLoadInvites());
        await Promise.all(jobs.map(p => p.catch(() => {})));
    } finally {
        AK.syncing = false;
    }
    akRenderAll();
    if (!akEl('view-chat').classList.contains('hidden')) akRenderChat();
    if (!akEl('view-team').classList.contains('hidden')) akRenderTeam();
    if (!akEl('view-inbox').classList.contains('hidden')) akRenderInboxPage();
    if (!akEl('view-members').classList.contains('hidden')) akRenderMembersList();
}

async function akLoadMembers() {
    const r = await AK.client.request('GET', '/api/members');
    if (r.status === 200 && r.json) {
        AK.members = r.json.members || [];
        AK.user = Object.assign({}, AK.user, (AK.members.find(m => m.isMe) || {}));
    }
}

async function akLoadItems() {
    const q = (akEl('ak-search-items') && akEl('ak-search-items').value || '').trim();
    const r = await AK.client.request('GET', '/api/items?limit=200' + (q ? '&q=' + encodeURIComponent(q) : ''));
    if (r.status === 200 && r.json) AK.items = r.json.items || [];
}

async function akLoadScans() {
    const mulai = Date.now();
    const r = await AK.client.request('GET', '/api/scans?limit=100');
    // Abaikan jawaban yang mulai diminta SEBELUM scan terakhir dikirim: data lama
    // tidak boleh menimpa daftar terbaru (efek samping polling 4 detik).
    if (r.status === 200 && r.json && (AK.lastScanWriteAt || 0) <= mulai) {
        AK.scans = r.json.scans || [];
    }
}

async function akLoadStock() {
    const r = await AK.client.request('GET', '/api/stock-log');
    if (r.status === 200 && r.json) AK.stock = r.json.log || [];
}

async function akLoadActivity() {
    const r = await AK.client.request('GET', '/api/activity?limit=40');
    if (r.status === 200 && r.json) AK.activity = r.json.activity || [];
}

async function akLoadInvites() {
    const r = await AK.client.request('GET', '/api/invites');
    if (r.status === 200 && r.json) AK.invites = r.json.invites || [];
}

async function akLoadRooms() {
    const r = await AK.client.request('GET', '/api/chat/rooms');
    if (r.status === 200 && r.json) {
        AK.rooms = r.json.rooms || [];
        if (!AK.activeRoom && AK.rooms.length) {
            const group = AK.rooms.find(x => x.type === 'group') || AK.rooms[0];
            AK.activeRoom = group.id;
        }
        akUpdateChatBadge();
    }
}

/* ---------------------------------------------------- realtime events */
function akOnEvent(msg) {
    if (!msg || !msg.t) return;
    if (msg.t === 'scan' && msg.scan) {
        if (akIsOperator()) {
            AK.scans.unshift(msg.scan);
            const known = msg.scan.item ? (msg.scan.item.name + ' · stok ' + msg.scan.item.stock) : 'barang baru — perlu diisi';
            akLocalNotify('Scan dari ' + msg.scan.scannerName, msg.scan.barcode + ' — ' + known);
            akNotify('Kode masuk dari ' + msg.scan.scannerName);
            akRenderAll();
            if (!akEl('view-inbox').classList.contains('hidden')) akRenderInboxPage();
            if (window.Android && window.Android.vibrate) { try { window.Android.vibrate(60); } catch (e) {} }
        }
    }
    if (msg.t === 'presence') {
        AK.online = {};
        (msg.online || []).forEach(u => { AK.online[u.userId] = u; });
        akRenderTeam();
        akRenderChatRooms();
    }
}

function akOnMessageEvent(msg) {
    const m = msg.message;
    if (!m) return;
    if (!AK.activeRoom) AK.activeRoom = m.roomId;
    if (m.roomId === AK.activeRoom) {
        if (!AK.messages.some(x => x.id === m.id)) AK.messages.push(m);
        akRenderMessages();
        if (m.senderId !== AK.user.id) {
            AK.client.request('POST', '/api/chat/read', { roomId: m.roomId, upTo: m.at }).then(() => {});
        }
    }
    if (m.senderId !== AK.user.id && (m.roomId !== AK.activeRoom || akEl('view-chat').classList.contains('hidden'))) {
        akLocalNotify(m.senderName, m.kind === 'barcode' ? 'Mengirim barcode ' + m.barcode : (m.body || ''));
    }
    akLoadRooms();
    akRenderChatRooms();
}

/* ------------------------------------------------------------ render */
function akRenderAll() {
    akMountServerPanels();
    const loggedIn = !!(AK.user && AK.client && AK.client.token);
    akShow('ak-store-gate', !loggedIn);
    akShow('ak-store', loggedIn);
    akShow('ak-chat-gate', !loggedIn);
    akShow('ak-chat', loggedIn);

    if (loggedIn) {
        const avatar = akEl('ak-me-avatar');
        if (avatar) avatar.textContent = akInitials(AK.user.name);
        const name = akEl('ak-me-name');
        if (name) name.textContent = AK.user.name;
        const role = akEl('ak-me-role');
        if (role) role.textContent = akRoleLabel(AK.user.role) + ' · ' + ((AK.workspace && AK.workspace.name) || '');
        const pill = akEl('ak-sync-pill');
        if (pill) {
            const state = AK.client.state;
            pill.textContent = state === 'online' ? 'terhubung' : (state === 'connecting' ? 'menyambung…' : 'offline');
            pill.className = 'px-2 py-1 rounded-full text-[10px] font-bold ' +
                (state === 'online' ? 'bg-emerald-50 text-emerald-700' : (state === 'connecting' ? 'bg-amber-50 text-amber-700' : 'bg-zinc-100 text-zinc-600'));
        }
        const items = AK.items.length;
        const stock = AK.items.reduce((sum, i) => sum + (i.stock || 0), 0);
        const inbox = AK.scans.filter(s => s.status === 'new').length;
        if (akEl('ak-stat-items')) akEl('ak-stat-items').textContent = items;
        if (akEl('ak-stat-stock')) akEl('ak-stat-stock').textContent = stock;
        if (akEl('ak-stat-inbox')) akEl('ak-stat-inbox').textContent = inbox;
        akRenderStoreActions();
        akRenderItems();
        akRenderInbox();
        akRenderStock();
        akRenderChatRooms();
        const pending = AK.client.pending.length;
        const sp = akEl('ak-scan-pending');
        if (sp) {
            sp.textContent = pending + ' menunggu';
            sp.classList.toggle('hidden', pending === 0);
        }
    }
    akUpdateChatBadge();
    akRenderNavBadges();
}

function akRenderStoreActions() {
    const box = akEl('ak-store-actions');
    if (!box) return;
    const card = (icon, title, subtitle, action, extra) =>
        '<button onclick="' + action + '" class="relative flex flex-col items-start gap-1.5 p-4 rounded-2xl ' +
        (extra || 'border border-zinc-200 bg-white') + ' tap-scale text-left">' +
        '<span class="text-xs font-extrabold">' + title + '</span>' +
        '<span class="text-[10px] opacity-70 leading-snug">' + subtitle + '</span></button>';

    if (akIsOperator()) {
        const inbox = AK.scans.filter(s => s.status === 'new').length;
        box.innerHTML =
            card('', 'Scan Inbox' + (inbox ? ' (' + inbox + ')' : ''), 'Kode masuk realtime dari scanner', 'akGo(\'inbox\')',
                inbox ? 'bg-emerald-600 text-white' : 'border border-zinc-200 bg-white') +
            card('', 'Tambah Barang', 'Input barang baru + stok', 'akOpenItemForm()') +
            card('', 'Chat Tim', 'Grup & pribadi', 'akGo(\'chat\')') +
            card('', 'Anggota', 'Akun scanner & undangan', 'akGo(\'members\')');
    } else {
        box.innerHTML =
            card('', 'Pindai Barcode', 'Kirim kode ke Operator', 'akGo(\'scan\')', 'bg-zinc-900 text-white') +
            card('', 'Scan Inbox', 'Status kode yang Anda kirim', 'akGo(\'scan\')') +
            card('', 'Chat Tim', 'Grup & pribadi', 'akGo(\'chat\')') +
            card('', 'Workspace', 'Status tim & koneksi', 'akGo(\'team\')');
    }
}

/* Layar lebar (PC/laptop): inventaris tampil sebagai tabel yang nyaman dibaca.
   Di HP tetap berupa kartu seperti sebelumnya. */
function akLayarLebar() {
    try { return !!(window.matchMedia && window.matchMedia('(min-width: 1024px)').matches); }
    catch (e) { return false; }
}

function akItemsTableHtml(items) {
    return '<div class="ak-table-wrap"><table class="ak-table">' +
        '<thead><tr>' +
        '<th>Barang</th><th>Kategori</th><th class="ak-num">Stok</th>' +
        '<th class="ak-num">Harga beli</th><th class="ak-num">Harga jual</th>' +
        '</tr></thead><tbody>' +
        items.map(item => {
            const low = item.stock <= 3;
            return '<tr onclick="akOpenItem(\'' + akEsc(item.id) + '\')">' +
                '<td><span class="block text-[13px] font-bold text-zinc-900">' + akEsc(item.name) + '</span>' +
                '<span class="block font-mono text-[10.5px] text-zinc-400">' + akEsc(item.barcode) + '</span></td>' +
                '<td class="text-zinc-600">' + (item.category ? akEsc(item.category) : '—') + '</td>' +
                '<td class="ak-num ' + (low ? 'ak-low' : 'text-zinc-900 font-bold') + '">' + item.stock + '</td>' +
                '<td class="ak-num text-zinc-600">' + akMoney(item.buyPrice) + '</td>' +
                '<td class="ak-num text-zinc-600">' + akMoney(item.sellPrice) + '</td>' +
                '</tr>';
        }).join('') +
        '</tbody></table></div>';
}

function akRenderItems() {
    const box = akEl('ak-items-list');
    if (!box) return;
    if (!AK.items.length) {
        box.innerHTML = '<div class="bg-white border border-zinc-200 rounded-2xl p-6 text-center text-xs text-zinc-500">' +
            (akIsOperator() ? 'Belum ada barang. Ketuk “Tambah Barang” untuk mulai.' : 'Belum ada barang terdaftar.') + '</div>';
        return;
    }
    if (akLayarLebar()) {
        box.innerHTML = akItemsTableHtml(AK.items);
        return;
    }
    box.innerHTML = AK.items.map(item => {
        const low = item.stock <= 3;
        return '<button onclick="akOpenItem(\'' + akEsc(item.id) + '\')" class="w-full text-left bg-white border border-zinc-200 rounded-2xl p-3.5 flex items-center gap-3 tap-scale">' +
            '<span class="w-10 h-10 rounded-xl bg-zinc-100 flex items-center justify-center shrink-0 text-[11px] font-extrabold text-zinc-500">' + akEsc(akInitials(item.name)) + '</span>' +
            '<span class="min-w-0 flex-1">' +
            '<span class="block text-sm font-bold text-zinc-900 truncate">' + akEsc(item.name) + '</span>' +
            '<span class="block text-[10px] text-zinc-400 font-mono">' + akEsc(item.barcode) + (item.category ? ' · ' + akEsc(item.category) : '') + '</span>' +
            '<span class="block text-[11px] text-zinc-500 mt-0.5">Beli ' + akMoney(item.buyPrice) + ' · Jual ' + akMoney(item.sellPrice) + '</span>' +
            '</span>' +
            '<span class="text-right shrink-0">' +
            '<span class="block text-sm font-extrabold ' + (low ? 'text-rose-600' : 'text-zinc-900') + '">' + item.stock + '</span>' +
            '<span class="block text-[9px] font-bold uppercase tracking-wide text-zinc-400">stok</span>' +
            '</span></button>';
    }).join('');
}

function akScanCard(scan, compact) {
    const statusMap = {
        new: ['Baru', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
        received: ['Diterima', 'bg-zinc-100 text-zinc-700 border-zinc-200'],
        registered: ['Tersimpan', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
        rejected: ['Ditolak', 'bg-rose-50 text-rose-700 border-rose-200'],
        ignored: ['Diabaikan', 'bg-zinc-100 text-zinc-500 border-zinc-200']
    };
    const st = statusMap[scan.status] || statusMap.new;
    const item = scan.item;
    return '<div class="bg-white border border-zinc-200 rounded-2xl p-3.5 space-y-2">' +
        '<div class="flex items-start justify-between gap-2">' +
        '<div class="min-w-0">' +
        '<p class="text-base font-extrabold font-mono tracking-wide text-zinc-900">' + akEsc(scan.barcode) + '</p>' +
        '<p class="text-[11px] text-zinc-500">' + akEsc(scan.scannerName || 'Scanner') + ' · ' + akAgo(scan.at) + '</p>' +
        '</div>' +
        '<span class="px-2 py-1 rounded-full border text-[10px] font-bold shrink-0 ' + st[1] + '">' + st[0] + '</span>' +
        '</div>' +
        (item
            ? '<div class="rounded-xl bg-zinc-50 border border-zinc-200/80 p-2.5">' +
              '<p class="text-xs font-bold text-zinc-900 truncate">' + akEsc(item.name) + '</p>' +
              '<p class="text-[10px] text-zinc-500 mt-0.5">Stok ' + item.stock + ' · Beli ' + akMoney(item.buyPrice) + ' · Jual ' + akMoney(item.sellPrice) + '</p>' +
              '</div>'
            : '<div class="rounded-xl bg-amber-50 border border-amber-200 p-2.5">' +
              '<p class="text-[11px] font-extrabold text-amber-800">BARANG BARU · belum terdaftar</p>' +
              '<p class="text-[10px] text-amber-700">Isi nama, kategori, stok, dan harga untuk mendaftarkannya.</p>' +
              '</div>') +
        (scan.note ? '<p class="text-[10px] text-zinc-500 italic">“' + akEsc(scan.note) + '”</p>' : '') +
        (!compact
            ? '<div class="flex gap-2 pt-0.5">' +
              '<button onclick="akSalinKode(\'' + akEsc(scan.barcode) + '\')" class="px-3 py-2 rounded-xl border border-zinc-200 text-[11px] font-bold text-zinc-700 tap-scale">Salin Kode</button>' +
              '</div>'
            : '') +
        (akIsOperator() && !compact && scan.status !== 'registered'
            ? '<div class="flex gap-2 pt-0.5">' +
              '<button onclick="akOpenItemForm({barcode:\'' + akEsc(scan.barcode) + '\',scanId:\'' + akEsc(scan.id) + '\',name:' + (item ? '\'' + akEsc(item.name).replace(/'/g, '') + '\'' : 'null') + '})" class="flex-1 py-2 rounded-xl bg-zinc-900 text-white text-[11px] font-bold tap-scale">' +
              (item ? 'Perbarui Barang' : 'Isi Barang') + '</button>' +
              (scan.status === 'new'
                  ? '<button onclick="akScanStatus(\'' + akEsc(scan.id) + '\',\'received\')" class="px-3 py-2 rounded-xl border border-zinc-200 text-[11px] font-bold text-zinc-700 tap-scale">Terima Kode</button>'
                  : '') +
              '<button onclick="akChatBarcode(\'' + akEsc(scan.barcode) + '\')" class="px-3 py-2 rounded-xl border border-zinc-200 text-[11px] font-bold text-zinc-700 tap-scale">Chat</button>' +
              '</div>'
            : '') +
        '</div>';
}

function akRenderInbox() {
    const box = akEl('ak-inbox-list');
    if (!box) return;
    const rows = AK.scans.filter(s => s.status !== 'ignored').slice(0, 8);
    box.innerHTML = rows.length
        ? rows.map(s => akScanCard(s, true)).join('')
        : '<div class="bg-white border border-zinc-200 rounded-2xl p-6 text-center text-xs text-zinc-500">Belum ada kode masuk.</div>';
}

function akRenderInboxPage() {
    const box = akEl('ak-inbox-full');
    if (!box) return;
    const rows = AK.scans.filter(s => !AK.inboxFilter || s.status === AK.inboxFilter);
    box.innerHTML = rows.length
        ? rows.map(s => akScanCard(s)).join('')
        : '<div class="bg-white border border-zinc-200 rounded-2xl p-6 text-center text-xs text-zinc-500">Tidak ada kode pada filter ini.</div>';
}

function akInboxFilter(filter) {
    AK.inboxFilter = filter;
    ['new', 'received', 'all'].forEach(key => {
        const el = akEl('ak-ifilter-' + key);
        if (!el) return;
        const on = (filter || 'all') === (key === 'all' ? '' : key);
        el.className = 'flex-1 py-2 rounded-lg text-[11px] font-bold ' + (on ? 'bg-white text-zinc-900' : 'text-zinc-500');
    });
    akRenderInboxPage();
}

function akRenderStock() {
    const box = akEl('ak-stock-list');
    if (!box) return;
    if (!AK.stock.length) {
        box.innerHTML = '<div class="bg-white border border-zinc-200 rounded-2xl p-6 text-center text-xs text-zinc-500">Belum ada perubahan stok.</div>';
        return;
    }
    box.innerHTML = AK.stock.slice(0, 60).map(row =>
        '<div class="bg-white border border-zinc-200 rounded-xl p-3 flex items-center justify-between gap-2">' +
        '<div class="min-w-0">' +
        '<p class="text-xs font-bold text-zinc-900 truncate">' + akEsc(row.itemName || 'Barang') + '</p>' +
        '<p class="text-[10px] text-zinc-500">' + akEsc(row.reason || 'penyesuaian') + ' · ' + akEsc(row.actor) + ' · ' + akAgo(row.at) + '</p>' +
        '</div>' +
        '<div class="text-right shrink-0">' +
        '<p class="text-xs font-extrabold ' + (row.delta > 0 ? 'text-emerald-600' : 'text-rose-600') + '">' + (row.delta > 0 ? '+' : '') + row.delta + '</p>' +
        '<p class="text-[10px] text-zinc-400">' + row.before + ' → ' + row.after + '</p>' +
        '</div></div>').join('');
}

function akRenderMyScans() {
    const box = akEl('ak-my-scans');
    if (!box) return;
    const own = AK.scans.filter(s => !AK.user || s.scannerId === AK.user.id).slice(0, 20);
    box.innerHTML = own.length
        ? own.map(s => {
            const label = s.status === 'new' ? 'Menunggu Operator' : (s.status === 'received' ? 'Diterima Operator' : (s.status === 'registered' ? 'Barang terdaftar' : 'Diabaikan'));
            const color = s.status === 'new' ? 'text-amber-600' : (s.status === 'registered' ? 'text-indigo-600' : 'text-emerald-600');
            return '<div class="flex items-center justify-between gap-2 rounded-xl border border-zinc-200 p-2.5">' +
                '<div class="min-w-0"><p class="text-xs font-bold font-mono text-zinc-900">' + akEsc(s.barcode) + '</p>' +
                '<p class="text-[10px] text-zinc-500">' + (s.item ? akEsc(s.item.name) + ' · stok ' + s.item.stock : 'BARANG BARU · belum terdaftar') + ' · ' + akClock(s.at) + '</p></div>' +
                '<div class="shrink-0 text-right space-y-1">' +
                '<p class="text-[10px] font-bold ' + color + '">' + label + '</p>' +
                '<button onclick="akSalinKode(\'' + akEsc(s.barcode) + '\')" class="px-2 py-1 rounded-lg border border-zinc-200 text-[9px] font-bold text-zinc-600 tap-scale">Salin</button>' +
                '</div></div>';
        }).join('')
        : '<p class="text-[11px] text-zinc-500">Belum ada kiriman.</p>';
}

function akRenderChatRooms() {
    const box = akEl('ak-chat-rooms');
    if (!box) return;
    if (!AK.rooms.length) { box.innerHTML = ''; return; }
    box.innerHTML = AK.rooms.map(room => {
        const active = room.id === AK.activeRoom;
        const other = AK.members.find(m => m.name === room.name);
        const dot = room.type === 'dm' && other && AK.online[other.id] ? '<span class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1"></span>' : '';
        return '<button onclick="akOpenRoom(\'' + akEsc(room.id) + '\')" class="px-3 py-2 rounded-xl border whitespace-nowrap text-[11px] font-bold tap-scale ' +
            (active ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-700 border-zinc-200') + '">' +
            dot + (room.type === 'group' ? '# ' : '') + akEsc(room.name) +
            (room.unread ? ' <span class="ml-1 px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[9px]">' + room.unread + '</span>' : '') +
            '</button>';
    }).join('');
}

function akRenderChat() {
    akShow('ak-chat-gate', !AK.user);
    akShow('ak-chat', !!AK.user);
    if (!AK.user) return;
    akRenderChatRooms();
    const room = AK.rooms.find(r => r.id === AK.activeRoom);
    const title = akEl('ak-chat-title');
    if (title) title.textContent = room ? room.name : 'Chat Tim';
    akRenderMessages();
}

function akRenderMessages() {
    const box = akEl('ak-chat-messages');
    if (!box) return;
    if (!AK.messages.length) {
        box.innerHTML = '<p class="text-center text-[11px] text-zinc-400 py-8">Belum ada pesan. Mulai percakapan.</p>';
        return;
    }
    const onlineIds = Object.keys(AK.online);
    box.innerHTML = AK.messages.map(m => {
        const mine = m.senderId === AK.user.id;
        const isBarcode = m.kind === 'barcode';
        const readBy = (m.readBy || []).filter(id => id !== m.senderId);
        const status = mine ? (readBy.length ? 'Dibaca ' + readBy.length : 'Terkirim') : '';
        return '<div class="flex ' + (mine ? 'justify-end' : 'justify-start') + '">' +
            '<div class="max-w-[85%] rounded-2xl px-3 py-2 ' + (mine ? 'bg-zinc-900 text-white' : 'bg-white border border-zinc-200 text-zinc-900') + '">' +
            (!mine ? '<p class="text-[10px] font-bold opacity-70 mb-0.5">' + akEsc(m.senderName) + ' · ' + akRoleLabel(m.senderRole) + '</p>' : '') +
            (isBarcode
                ? '<button onclick="akOpenBarcodeCard(\'' + akEsc(m.barcode) + '\')" class="block text-left w-full">' +
                  '<span class="text-[9px] font-bold uppercase tracking-wider opacity-60">Kartu Barcode</span>' +
                  '<span class="block font-extrabold font-mono tracking-wide text-sm">' + akEsc(m.barcode) + '</span>' +
                  '<span class="block text-[10px] opacity-70 mt-0.5">' + (akIsOperator() ? 'Ketuk untuk isi barang' : 'Ketuk untuk lihat status') + '</span>' +
                  '</button>'
                : '<p class="text-sm whitespace-pre-wrap break-words">' + akEsc(m.body || '') + '</p>') +
            '<p class="text-[9px] opacity-60 mt-1 text-right">' + akClock(m.at) + (status ? ' · ' + status : '') + '</p>' +
            '</div></div>';
    }).join('');
    box.scrollTop = box.scrollHeight;
}

function akRenderTeam() {
    if (!akEl('view-team') || !AK.user) return;
    if (akEl('ak-team-name')) akEl('ak-team-name').textContent = (AK.workspace && AK.workspace.name) || 'Workspace';
    if (akEl('ak-team-room')) akEl('ak-team-room').textContent = (AK.workspace && AK.workspace.room) || '—';
    if (akEl('ak-team-server')) akEl('ak-team-server').textContent = AK.client.baseUrl || '—';
    if (akEl('ak-team-count')) akEl('ak-team-count').textContent = AK.members.length;
    if (akEl('ak-team-online')) akEl('ak-team-online').textContent = Object.keys(AK.online).length;
    if (akEl('ak-team-pending')) akEl('ak-team-pending').textContent = AK.client.pending.length;
    const live = akEl('ak-team-live');
    if (live) {
        const online = AK.client.state === 'online';
        live.innerHTML = '<span class="w-1.5 h-1.5 rounded-full ' + (online ? 'bg-emerald-400' : 'bg-amber-400') + '"></span>' + (online ? 'online' : 'offline');
        live.className = 'flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold ' + (online ? 'bg-emerald-500/20 text-emerald-200' : 'bg-white/10 text-white');
    }
    akMountServerPanels();
    akRefreshServerStatus();
    const actions = akEl('ak-team-actions');
    if (actions) {
        const btn = (label, sub, action) => '<button onclick="' + action + '" class="text-left p-3.5 rounded-2xl bg-white border border-zinc-200 tap-scale">' +
            '<span class="block text-xs font-extrabold text-zinc-900">' + label + '</span>' +
            '<span class="block text-[10px] text-zinc-500 mt-0.5">' + sub + '</span></button>';
        actions.innerHTML =
            btn('Scan', 'Kirim barcode', 'akGo(\'scan\')') +
            btn('Chat', 'Grup & pribadi', 'akGo(\'chat\')') +
            (akIsOperator() ? btn('Anggota', 'Kelola akun', 'akGo(\'members\')') : btn('Undangan', 'Minta ke Operator', 'akShowPairHelp()')) +
            btn('Keamanan', 'Password & perangkat', 'akGo(\'security\')');
    }
    const box = akEl('ak-team-members');
    if (box) {
        box.innerHTML = AK.members.map(m =>
            '<div class="flex items-center gap-2.5">' +
            '<span class="relative w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center text-[10px] font-extrabold text-zinc-600">' + akEsc(akInitials(m.name)) +
            (AK.online[m.id] ? '<span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white"></span>' : '') +
            '</span>' +
            '<span class="min-w-0 flex-1"><span class="block text-xs font-bold text-zinc-900 truncate">' + akEsc(m.name) + (m.isMe ? ' (Anda)' : '') + '</span>' +
            '<span class="block text-[10px] text-zinc-500">' + akRoleLabel(m.role) + (m.status !== 'active' ? ' · nonaktif' : '') + '</span></span>' +
            '</div>').join('');
    }
}

function akRenderMembersList() {
    const box = akEl('ak-members-list');
    if (!box) return;
    box.innerHTML = AK.members.map(m => {
        const canManage = akIsOwner() || (akIsOperator() && m.role === 'SCANNER');
        return '<div class="bg-white border border-zinc-200 rounded-2xl p-3.5">' +
            '<div class="flex items-start justify-between gap-2">' +
            '<div class="min-w-0">' +
            '<p class="text-sm font-bold text-zinc-900 truncate">' + akEsc(m.name) + (m.isMe ? ' (Anda)' : '') + '</p>' +
            '<p class="text-[11px] text-zinc-500 font-mono">@' + akEsc(m.username) + '</p>' +
            '<p class="text-[10px] mt-0.5 ' + (m.status === 'active' ? 'text-emerald-600' : 'text-rose-600') + '">' +
            akRoleLabel(m.role) + ' · ' + (m.status === 'active' ? (AK.online[m.id] ? 'online' : 'aktif') : 'nonaktif') + '</p>' +
            '</div>' +
            (canManage && !m.isMe
                ? '<button onclick="akMemberSheet(\'' + akEsc(m.id) + '\')" class="px-3 py-2 rounded-xl border border-zinc-200 text-[11px] font-bold text-zinc-700 tap-scale shrink-0">Kelola</button>'
                : '') +
            '</div></div>';
    }).join('');

    const inv = akEl('ak-invites-list');
    if (inv) {
        inv.innerHTML = AK.invites.length
            ? AK.invites.map(i =>
                '<div class="rounded-xl border border-zinc-200 p-2.5 flex items-center justify-between gap-2">' +
                '<div class="min-w-0"><p class="text-xs font-extrabold font-mono text-zinc-900">' + akEsc(i.code) + '</p>' +
                '<p class="text-[10px] text-zinc-500">' + akRoleLabel(i.role) + ' · dipakai ' + i.uses + '/' + i.maxUses + ' · sisa ' + Math.max(0, Math.round((i.expiresAt - Date.now()) / 3600000)) + ' jam</p></div>' +
                '<div class="flex gap-1.5 shrink-0">' +
                '<button onclick="akShowPairQr(\'' + akEsc(i.code) + '\')" class="px-2 py-1.5 rounded-lg bg-zinc-900 text-white text-[10px] font-bold tap-scale">QR</button>' +
                '<button onclick="akRevokeInvite(\'' + akEsc(i.code) + '\')" class="px-2 py-1.5 rounded-lg border border-rose-200 text-rose-600 text-[10px] font-bold tap-scale">Cabut</button>' +
                '</div></div>').join('')
            : '<p class="text-[11px] text-zinc-500">Belum ada undangan aktif.</p>';
    }

    const act = akEl('ak-activity-list');
    if (act) {
        act.innerHTML = AK.activity.slice(0, 25).map(a =>
            '<div class="flex items-start gap-2 text-[11px]">' +
            '<span class="w-1.5 h-1.5 rounded-full bg-zinc-300 mt-1.5 shrink-0"></span>' +
            '<span class="min-w-0"><span class="font-bold text-zinc-800">' + akEsc(a.actor) + '</span> ' +
            '<span class="text-zinc-500">' + akEsc(akActionLabel(a.action)) + '</span>' +
            '<span class="block text-[9px] text-zinc-400">' + akAgo(a.at) + '</span></span></div>').join('') ||
            '<p class="text-[11px] text-zinc-500">Belum ada aktivitas.</p>';
    }
}

function akActionLabel(action) {
    const map = {
        'auth.login': 'masuk', 'auth.logout': 'keluar', 'auth.login_failed': 'gagal masuk',
        'auth.password_change': 'mengganti password', 'member.create': 'menambah anggota',
        'member.update': 'mengubah anggota', 'member.delete': 'menghapus anggota',
        'member.reset_password': 'mereset password', 'member.join': 'bergabung lewat undangan',
        'invite.create': 'membuat undangan', 'invite.revoke': 'mencabut undangan',
        'item.create': 'menambah barang', 'item.update': 'mengubah barang', 'item.delete': 'menghapus barang',
        'item.stock': 'mengubah stok', 'scan.status': 'memproses scan',
        'device.revoke': 'mencabut perangkat', 'session.revoke': 'mencabut sesi',
        'workspace.pin_rotate': 'membuat PIN baru', 'backup.export': 'mengekspor cadangan',
        'backup.restore': 'memulihkan cadangan', 'chat.dm_create': 'membuat chat pribadi',
        'chat.group_create': 'membuat grup chat', 'workspace.create': 'membuat workspace',
        'workspace.transfer': 'mengalihkan kepemilikan'
    };
    return map[action] || action;
}

function akUpdateChatBadge() {
    const unread = AK.rooms.reduce((n, r) => n + (r.unread || 0), 0);
    AK.chatUnread = unread;
    const badge = akEl('ak-chat-badge');
    if (badge) {
        badge.textContent = unread;
        badge.classList.toggle('hidden', unread === 0);
    }
    const nav = akEl('ak-nav-chat-badge');
    if (nav) {
        nav.textContent = unread;
        nav.classList.toggle('hidden', unread === 0);
    }
}

function akRenderNavBadges() {
    const inbox = AK.scans.filter(s => s.status === 'new').length;
    const badge = akEl('ak-nav-inbox-badge');
    if (badge) {
        badge.textContent = inbox;
        badge.classList.toggle('hidden', inbox === 0);
    }
}

function akLoading(on) {
    ['ak-login-error'].forEach(() => {});
    const buttons = document.querySelectorAll('#view-login button[type="submit"]');
    buttons.forEach(b => { b.disabled = !!on; b.classList.toggle('opacity-60', !!on); });
}

/* ------------------------------------------------------------ toko tab */
function akStoreTab(tab) {
    AK.storeTab = tab;
    ['items', 'inbox', 'stock'].forEach(key => {
        akShow('ak-pane-' + key, key === tab);
        const btn = akEl('ak-tab-' + key);
        if (!btn) return;
        const on = key === tab;
        btn.className = 'flex-1 py-2 rounded-lg text-[11px] font-bold ' + (on ? 'bg-white text-zinc-900' : 'text-zinc-500');
    });
    if (tab === 'inbox') akRenderInbox();
    if (tab === 'stock') akRenderStock();
    if (tab === 'items') akRenderItems();
}

var akSearchTimer = null;
function akCariBarang(value) {
    clearTimeout(akSearchTimer);
    akSearchTimer = setTimeout(async () => {
        await akLoadItems();
        akRenderItems();
    }, 220);
}

/* ------------------------------------------------- bunyi scanner (bip) */
/*
 * Bunyi "bip" khas mesin kasir saat barcode terbaca. Dibuat dengan Web Audio
 * (tanpa berkas audio, tetap offline). Konteks audio dibuka pada sentuhan
 * pertama supaya Android/Chrome tidak memblokir suara.
 */
function akAudioScan() {
    try {
        let ctx = null;
        try { if (typeof sharedAudioCtx !== 'undefined' && sharedAudioCtx) ctx = sharedAudioCtx; } catch (e) {}
        if (!ctx && window.__akScanAudio) ctx = window.__akScanAudio;
        if (!ctx) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return null;
            ctx = new Ctx();
            window.__akScanAudio = ctx;
        }
        if (ctx.state === 'suspended' && ctx.resume) {
            try { ctx.resume(); } catch (e) {}
        }
        return ctx;
    } catch (e) { return null; }
}

function akBeepAktif() {
    try {
        if (typeof store !== 'undefined' && store && store.settings && store.settings.scanBeep === false) return false;
        if (typeof localStorage !== 'undefined' && localStorage.getItem('amanahku.beep.v1') === 'off') return false;
    } catch (e) {}
    return true;
}

// `jenis` dipertahankan demi kompatibilitas pemanggil lama, tetapi semua
// jenis kini berbunyi sama: satu bip pendek saat barcode dipindai.
function akScanBeep(jenis) {
    if (!akBeepAktif()) return;
    const ctx = akAudioScan();
    // Getar singkat tetap jalan walau audio diblokir perangkat.
    try {
        if (navigator && navigator.vibrate) navigator.vibrate(22);
        else if (window.Android && window.Android.vibrate) window.Android.vibrate(22);
    } catch (e) {}
    if (!ctx) return;
    try {
        // Satu bunyi saja: "bip" pendek ~2,7 kHz, sama seperti scanner mesin kasir.
        // Tidak ada nada konfirmasi/gagal/antrean — bunyi hanya saat barcode dipindai.
        // Bip kasir: dua komponen tajam (2,7 kHz + 4 kHz) supaya terdengar "klik" keras
        // seperti scanner toko, bukan nada pelan.
        const pola = [[2730, 0, 0.13], [4100, 0, 0.05]];
        const mulai = ctx.currentTime + 0.005;
        for (const [freq, delay, durasi] of pola) {
            const t0 = mulai + delay;
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'square';
            osc.frequency.setValueAtTime(freq, t0);
            gain.gain.setValueAtTime(0.0001, t0);
            gain.gain.exponentialRampToValueAtTime(0.85, t0 + 0.004);
            gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durasi * 0.9);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t0);
            osc.stop(t0 + durasi + 0.03);
        }
    } catch (e) {}
}

// Siapkan mesin audio pada sentuhan pertama (kebijakan autoplay Android/Chrome).
(function () {
    if (typeof document === 'undefined' || !document.addEventListener) return;
    const siap = () => { try { akAudioScan(); } catch (e) {} };
    document.addEventListener('pointerdown', siap, { passive: true });
    document.addEventListener('keydown', siap, { passive: true });
})();

/* ------------------------------------------------------------ scan kirim */
async function akScanSend(code, note, opts) {
    const barcode = String(code || '').trim();
    if (!barcode) return;
    const force = !!(opts && opts.force);                                // pindai ulang manual
    const form = (opts && opts.form) || null;                            // isian dari Form Scanner
    const now = Date.now();
    if (!force && AK.cam.last === barcode && now - AK.cam.lastAt < 2500) return;   // cegah kiriman ganda
    AK.cam.last = barcode;
    AK.cam.lastAt = now;
    AK.seenBarcode[barcode] = now;

    const box = akEl('ak-scan-result');
    const showResult = (state, title, detail) => {
        if (!box) return;
        box.className = 'rounded-2xl p-4 border ' + state;
        box.innerHTML = '<div class="flex items-start justify-between gap-2">' +
            '<p class="text-[10px] font-bold uppercase tracking-wider">' + akEsc(title) + '</p>' +
            '<span class="px-2 py-0.5 rounded-full bg-white/70 border border-current text-[9px] font-bold shrink-0">' + akEsc(akBarcodeFormat(barcode)) + '</span>' +
            '</div>' +
            '<p class="text-xl font-extrabold font-mono tracking-wide mt-1">' + akEsc(barcode) + '</p>' +
            '<p class="text-[11px] mt-1 leading-relaxed">' + detail + '</p>' +
            '<div class="mt-2 grid grid-cols-2 gap-2">' +
            '<button onclick="akSalinKode(\'' + akEsc(barcode) + '\')" class="py-2 rounded-xl bg-current/10 border border-current/40 text-[11px] font-bold tap-scale">Salin Kode</button>' +
            '<button onclick="akScanSend(\'' + akEsc(barcode) + '\', null, { force: true })" class="py-2 rounded-xl border border-current/40 text-[11px] font-bold tap-scale">Kirim Ulang</button>' +
            '</div>';
        box.classList.remove('hidden');
    };

    // Dulu: status realtime "offline" langsung membuat scan masuk antrean, walau HTTP
    // sebenarnya masih bisa. Itu sebab scan tidak pernah sampai ke admin. Sekarang
    // tetap DICOBA kirim lewat HTTP; antrean hanya bila benar-benar tidak terjangkau.
    if (!AK.user || !AK.client.token) {
        AK.client.queue('scan', {
            barcode, note: note || null,
            name: form ? form.name : undefined,
            stock: form ? form.stock : undefined,
            category: form ? form.category : undefined
        });
        showResult('bg-amber-50 border-amber-200 text-amber-900', 'Disimpan di antrean (belum masuk)',
            'Masuk dulu ke akun Anda; kode akan terkirim otomatis setelah tersambung.');
        akRenderAll();
        return;
    }

    try {
        const r = await AK.client.request('POST', '/api/scans', {
            barcode, note: note || null,
            name: form ? form.name : undefined,
            stock: form ? form.stock : undefined,
            category: form ? form.category : undefined,
            clientId: 's-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 8)
        });
        if (r.status === 0) {
            // Server benar-benar tidak terjangkau → simpan di antrean, jangan hilang.
            AK.client.queue('scan', {
                barcode, note: note || null,
                name: form ? form.name : undefined,
                stock: form ? form.stock : undefined,
                category: form ? form.category : undefined
            });
            showResult('bg-amber-50 border-amber-200 text-amber-900', 'Disimpan di antrean',
                'Server tidak terjangkau. Kode dikirim otomatis saat koneksi pulih.');
            akRenderAll();
            return;
        }
        if (r.status !== 200) {
            showResult('bg-rose-50 border-rose-200 text-rose-900', 'Gagal mengirim', akEsc((r.json && r.json.message) || 'Coba lagi.'));
            return;
        }
        const scan = r.json.scan;
        AK.lastScanWriteAt = Date.now();
        AK.scans = [scan].concat((AK.scans || []).filter(x => x.id !== scan.id));
        if (scan.item) {
            showResult('bg-emerald-50 border-emerald-200 text-emerald-900', 'Barang terdaftar — terkirim',
                'Barang: <b>' + akEsc(scan.item.name) + '</b> · stok ' + scan.item.stock +
                ' · beli ' + akMoney(scan.item.buyPrice) + ' · jual ' + akMoney(scan.item.sellPrice));
        } else {
            showResult('bg-indigo-50 border-indigo-200 text-indigo-900', 'BARANG BARU — terkirim',
                'Barcode belum terdaftar di Toko. Sudah masuk <b>Scan Inbox Operator</b> dengan status <b>BARANG BARU</b>; operator akan mengisi nama, kategori, stok, dan harganya.');
        }
        akRenderMyScans();
        akRenderAll();
        if (window.Android && window.Android.vibrate) { try { window.Android.vibrate(40); } catch (e) {} }
    } catch (e) {
        AK.client.queue('scan', { barcode, note: note || null });
        showResult('bg-amber-50 border-amber-200 text-amber-900', 'Disimpan di antrean',
            'Server tidak terjangkau. Kode dikirim otomatis saat koneksi pulih.');
    }
}

/* --------------------------- OPERATOR: setujui (stok tidak ditimpa) / tolak */
function akScanFind(id) {
    return (AK.scans || []).find(x => x.id === id) || null;
}

function akScanApproveOpen(id) {
    const sc = akScanFind(id);
    if (!sc) { akNotify('Data scan tidak ditemukan'); return; }
    const item = sc.item;
    akSheetOpen(
        '<h3 class="text-base font-extrabold text-zinc-900">Setujui Scan</h3>' +
        '<p class="text-[11px] text-zinc-500 mt-0.5">Periksa isian Scanner sebelum menyimpan.</p>' +
        '<div class="mt-3 rounded-xl bg-zinc-50 border border-zinc-200 p-2.5">' +
        '<p class="font-mono font-extrabold text-sm text-zinc-900 break-all">' + akEsc(sc.barcode) + '</p>' +
        '<p class="text-[10px] text-zinc-500 mt-0.5">' + akEsc(sc.scannerName || 'Scanner') + ' · ' + akAgo(sc.at) + ' · ' + akEsc(akBarcodeFormat(sc.barcode)) + '</p>' +
        '<button onclick="akSalinKode(\'' + akEsc(sc.barcode) + '\')" class="mt-2 w-full py-2 rounded-xl border border-zinc-200 text-[11px] font-bold text-zinc-700 tap-scale">Salin Kode</button>' +
        '</div>' +
        (item ? '<p class="mt-2 text-[11px] text-zinc-600">Barang sudah ada: <b>' + akEsc(item.name) + '</b> · stok sekarang <b>' + item.stock + '</b>. Stok lama tidak ditimpa — isi penyesuaian.</p>' : '') +
        '<div class="mt-3 space-y-2.5">' +
        '<div><label class="block text-[11px] font-semibold text-zinc-600 mb-1">Nama barang <span class="text-rose-500">*</span></label>' +
        '<input id="ak-ap-name" value="' + akEsc(sc.name || (item ? item.name : '')) + '" class="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"></div>' +
        (item
            ? '<div><label class="block text-[11px] font-semibold text-zinc-600 mb-1">Penyesuaian stok (+/− dari ' + item.stock + ')</label>' +
              '<input id="ak-ap-delta" inputmode="numeric" value="' + (sc.stock || 0) + '" class="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"></div>'
            : '<div><label class="block text-[11px] font-semibold text-zinc-600 mb-1">Stok awal <span class="text-rose-500">*</span></label>' +
              '<input id="ak-ap-stock" inputmode="numeric" value="' + (sc.stock === null || sc.stock === undefined ? 0 : sc.stock) + '" class="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"></div>') +
        '<div class="grid grid-cols-2 gap-2">' +
        '<div><label class="block text-[11px] font-semibold text-zinc-600 mb-1">Kategori</label>' +
        '<input id="ak-ap-cat" value="' + akEsc(sc.category || (item && item.category ? item.category : '')) + '" class="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"></div>' +
        '<div><label class="block text-[11px] font-semibold text-zinc-600 mb-1">Harga beli (opsional)</label>' +
        '<input id="ak-ap-buy" inputmode="numeric" value="' + (item ? item.buyPrice : '') + '" class="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"></div>' +
        '</div>' +
        '<div><label class="block text-[11px] font-semibold text-zinc-600 mb-1">Harga jual (opsional)</label>' +
        '<input id="ak-ap-sell" inputmode="numeric" value="' + (item ? item.sellPrice : '') + '" class="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"></div>' +
        '</div>' +
        '<p class="text-[10px] text-zinc-400 mt-2">Harga hanya diisi Operator — Scanner tidak pernah mengirim harga.</p>' +
        '<button onclick="akScanApproveKirim(\'' + akEsc(sc.id) + '\')" class="mt-3 w-full py-3 rounded-xl bg-emerald-600 text-white text-sm font-bold tap-scale">SIMPAN &amp; SETUJUI</button>' +
        '<button onclick="akSheetClose()" class="mt-2 w-full py-2.5 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700 tap-scale">Batal</button>'
    );
}

async function akScanApproveKirim(id) {
    const sc = akScanFind(id);
    if (!sc) return;
    const body = {
        name: (akEl('ak-ap-name').value || '').trim(),
        category: (akEl('ak-ap-cat').value || '').trim(),
        buyPrice: Number(akEl('ak-ap-buy').value || 0) || 0,
        sellPrice: Number(akEl('ak-ap-sell').value || 0) || 0
    };
    if (!body.name) { akNotify('Nama barang wajib diisi'); return; }
    if (sc.item) body.stockAdjust = Math.round(Number(akEl('ak-ap-delta').value || 0)) || 0;
    else body.stock = Math.round(Number(akEl('ak-ap-stock').value || 0)) || 0;
    akSheetClose();
    akLoading(true);
    try {
        const r = await AK.client.request('POST', '/api/scans/' + encodeURIComponent(id) + '/approve', body);
        if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal menyimpan'); return; }
        const idx = AK.scans.findIndex(x => x.id === id);
        if (idx >= 0) AK.scans[idx] = r.json.scan;
        akLoadData();
        akNotify('Barang tersimpan: ' + body.name);
    } catch (e) {
        akNotify('Tidak bisa menghubungi server');
    } finally {
        akLoading(false);
    }
}

async function akScanRejectPrompt(id) {
    const reason = prompt('Alasan menolak scan ini (tampil di HP Scanner):', 'Stok tidak sesuai');
    if (reason === null) return;
    akLoading(true);
    try {
        const r = await AK.client.request('POST', '/api/scans/' + encodeURIComponent(id) + '/reject', { reason: reason.trim() || 'Tidak sesuai' });
        if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal menolak'); return; }
        const idx = AK.scans.findIndex(x => x.id === id);
        if (idx >= 0) AK.scans[idx] = r.json.scan;
        akLoadData();
        akNotify('Scan ditolak');
    } catch (e) {
        akNotify('Tidak bisa menghubungi server');
    } finally {
        akLoading(false);
    }
}

/* --------------------------------------------- FORM SCANNER (sebelum kirim)
 * Barcode → form (nama WAJIB, stok WAJIB, kategori & catatan opsional) → kirim.
 * Tidak ada kolom harga sama sekali di sisi Scanner.
 */
function akScanFormBuka(barcode, opts) {
    const code = String(barcode || '').trim();
    if (!code) return;
    akScanBeep('bip');            // bunyi khas mesin kasir saat barcode terbaca
    const ref = (AK.items || []).find(i => i.barcode === code) || null;
    AK.scanForm = { barcode: code, ref, note: (opts && opts.note) || '' };
    akSheetOpen(
        '<div class="flex items-start justify-between gap-2 mb-1">' +
        '<div><h3 class="text-base font-extrabold text-zinc-900">Kirim ke Operator</h3>' +
        '<p class="text-[11px] text-zinc-500 mt-0.5">Lengkapi nama &amp; stok barang hasil scan.</p></div>' +
        '<span class="px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold shrink-0">' + akEsc(akBarcodeFormat(code)) + '</span>' +
        '</div>' +
        '<div class="mt-3 rounded-xl bg-zinc-50 border border-zinc-200 p-2.5">' +
        '<p class="text-[9px] font-bold uppercase tracking-wider text-zinc-400">Nomor barcode</p>' +
        '<p class="font-mono font-extrabold text-sm text-zinc-900 break-all">' + akEsc(code) + '</p>' +
        (ref ? '<p class="text-[10px] text-emerald-700 mt-1">Sudah terdaftar: ' + akEsc(ref.name) + ' · stok ' + ref.stock + '</p>'
             : '<p class="text-[10px] text-amber-700 mt-1">Belum terdaftar — akan masuk sebagai BARANG BARU.</p>') +
        '</div>' +
        '<div class="mt-3 space-y-2.5">' +
        '<div><label class="block text-[11px] font-semibold text-zinc-600 mb-1">Nama barang <span class="text-rose-500">*</span></label>' +
        '<input id="ak-sf-name" oninput="akScanFormValidasi()" value="' + (ref ? akEsc(ref.name) : '') + '" placeholder="contoh: Kopi Bubuk 250g" class="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"></div>' +
        '<div class="grid grid-cols-2 gap-2">' +
        '<div><label class="block text-[11px] font-semibold text-zinc-600 mb-1">Jumlah stok <span class="text-rose-500">*</span></label>' +
        '<input id="ak-sf-stock" inputmode="numeric" oninput="akScanFormValidasi()" placeholder="0" class="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"></div>' +
        '<div><label class="block text-[11px] font-semibold text-zinc-600 mb-1">Kategori</label>' +
        '<input id="ak-sf-cat" placeholder="opsional" value="' + (ref && ref.category ? akEsc(ref.category) : '') + '" class="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"></div>' +
        '</div>' +
        '<div><label class="block text-[11px] font-semibold text-zinc-600 mb-1">Catatan</label>' +
        '<input id="ak-sf-note" placeholder="opsional" class="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"></div>' +
        '</div>' +
        '<p id="ak-sf-error" class="hidden text-[11px] font-semibold text-rose-600 mt-2"></p>' +
        '<button id="ak-sf-submit" onclick="akScanFormKirim()" disabled class="mt-3 w-full py-3 rounded-xl bg-emerald-600 text-white text-sm font-bold tap-scale opacity-40">KIRIM KE OPERATOR</button>' +
        '<button onclick="akSheetClose()" class="mt-2 w-full py-2.5 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700 tap-scale">Batal</button>'
    );
    akScanFormValidasi();
}

function akScanFormValidasi() {
    const name = (akEl('ak-sf-name') && akEl('ak-sf-name').value || '').trim();
    const stockRaw = (akEl('ak-sf-stock') && akEl('ak-sf-stock').value || '').trim();
    const stock = Number(stockRaw);
    const valid = name.length >= 2 && stockRaw !== '' && Number.isFinite(stock) && stock >= 0 && stock <= 1000000;
    const btn = akEl('ak-sf-submit');
    if (btn) {
        btn.disabled = !valid;
        btn.classList.toggle('opacity-40', !valid);
    }
    const err = akEl('ak-sf-error');
    if (err) {
        if (stockRaw !== '' && (!Number.isFinite(stock) || stock < 0)) {
            err.textContent = 'Jumlah stok harus angka 0 atau lebih.';
            err.classList.remove('hidden');
        } else {
            err.classList.add('hidden');
        }
    }
    return valid;
}

async function akScanFormKirim() {
    if (!akScanFormValidasi()) return;
    const barcode = (AK.scanForm && AK.scanForm.barcode) || '';
    const form = {
        name: (akEl('ak-sf-name').value || '').trim(),
        stock: Math.round(Number(akEl('ak-sf-stock').value)),
        category: (akEl('ak-sf-cat').value || '').trim(),
        note: (akEl('ak-sf-note').value || '').trim()
    };
    akSheetClose();
    await akScanSend(barcode, form.note || null, { form, force: true });
}

function akScanManual() {
    const input = akEl('ak-scan-manual');
    if (!input) return;
    const value = (input.value || '').trim();
    if (!value) { akNotify('Ketik barcode dulu'); return; }
    input.value = '';
    akScanFormBuka(value);
}

function akScanStatus(id, status) {
    AK.client.request('POST', '/api/scans/' + encodeURIComponent(id) + '/status', { status })
        .then(r => {
            if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal memperbarui'); return; }
            const idx = AK.scans.findIndex(s => s.id === id);
            if (idx >= 0) AK.scans[idx] = r.json.scan;
            akRenderInboxPage();
            akRenderInbox();
            akRenderAll();
        });
}

/* ----------------------------------------------------------- kamera */
function akDecodeFrame(source, maxSide) {
    if (typeof akDecodeImage === 'function') {
        // fungsi lama tetap dipakai (BarcodeDetector/jsQR/AKBarcode 1D)
        return akDecodeFromCanvas(source, maxSide);
    }
    return akDecodeFromCanvas(source, maxSide);
}

function akDecodeFromCanvas(source, maxSide) {
    const w = source.videoWidth || source.naturalWidth || source.width;
    const h = source.videoHeight || source.naturalHeight || source.height;
    if (!w || !h) return '';
    const scale = Math.min(1, (maxSide || 900) / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    let image = null;
    try { image = ctx.getImageData(0, 0, canvas.width, canvas.height); } catch (e) { return ''; }
    try {
        if (window.AKBarcode && window.AKBarcode.decode) {
            const code = window.AKBarcode.decode(image);
            if (code) return code;
        }
    } catch (e) {}
    try {
        const decoder = window.jsQR || (typeof jsQR !== 'undefined' ? jsQR : null);
        if (decoder) {
            const qr = decoder(image.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
            if (qr && qr.data) return qr.data;
        }
    } catch (e) {}
    return '';
}

function akCameraIzin() {
    try {
        if (window.Android && window.Android.cameraState) return window.Android.cameraState();
    } catch (e) {}
    return 'unknown';
}

window.akCameraPermission = function (granted) {
    const info = akEl('ak-scan-cam-info');
    if (!granted) {
        if (info) info.textContent = 'Izin kamera ditolak — pakai foto atau ketik manual';
        akNotify('Izin kamera ditolak. Buka Setelan → Aplikasi → AmanahKu → Izin → Kamera');
        AK.cam.pending = false;
        return;
    }
    if (info) info.textContent = 'Menyiapkan kamera…';
    if (AK.cam.pending) {
        AK.cam.pending = false;
        akScanCamera(true);
    }
};

/** Label format barcode untuk ditampilkan (tidak menolak apa pun). */
function akBarcodeFormat(code) {
    const c = String(code || '').trim();
    if (!c) return 'Kosong';
    if (/^\d{13}$/.test(c)) return 'EAN-13';
    if (/^\d{12}$/.test(c)) return 'UPC-A';
    if (/^\d{8}$/.test(c)) return 'EAN-8 / UPC-E';
    if (/^\d{14}$/.test(c)) return 'ITF-14 / GTIN';
    if (/^\d+$/.test(c)) return 'Angka (' + c.length + ' digit)';
    if (/^[A-Za-z0-9\-\.\$\/\+% ]+$/.test(c)) return 'Code 128 / Code 39';
    return 'QR / teks';
}

function akScanCamera(on, mode) {
    if (mode) AK.cam.mode = mode;
    if (!on) {
        if (AK.cam.timer) { clearTimeout(AK.cam.timer); AK.cam.timer = 0; }
        if (AK.cam.stream) {
            try { AK.cam.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
            AK.cam.stream = null;
        }
        const video = akEl('ak-scan-video');
        if (video) { try { video.pause(); video.srcObject = null; } catch (e) {} }
        AK.cam.detector = null;
        const info = akEl('ak-scan-cam-info');
        if (info) info.textContent = 'Kamera mati';
        return;
    }
    // Izin kamera Android diminta lebih dulu (WebView tidak bisa memunculkan dialognya sendiri).
    if (window.Android && window.Android.cameraState && akCameraIzin() !== 'granted') {
        AK.cam.pending = true;
        const info0 = akEl('ak-scan-cam-info');
        if (info0) info0.textContent = 'Menunggu izin kamera…';
        try { window.Android.requestCameraPermission(); } catch (e) {}
        return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const info1 = akEl('ak-scan-cam-info');
        if (info1) info1.textContent = 'WebView tidak mendukung kamera — pakai foto/manual';
        akNotify('Kamera tidak tersedia di perangkat ini — gunakan foto atau input manual');
        return;
    }
    // Browser PC/laptop: kamera hanya diizinkan pada https atau localhost. Lewat IP LAN
    // (http://192.168.x.x:8787) Chrome/Edge memblokir kamera; foto & input manual tetap jalan.
    if (!window.Android && window.isSecureContext === false) {
        const info2 = akEl('ak-scan-cam-info');
        if (info2) info2.textContent = 'Kamera diblokir browser di alamat http — pakai Scan dari Foto / manual';
        akNotify('Kamera butuh https/localhost. Gunakan “Scan dari Foto” atau ketik barcode manual.');
        return;
    }
    const video = akEl('ak-scan-video');
    if (!video) return;
    video.muted = true;
    video.setAttribute('playsinline', 'true');
    navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false
    }).then(stream => {
        AK.cam.stream = stream;
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        return video.play().catch(() => {});
    }).then(() => {
        const info = akEl('ak-scan-cam-info');
        if (info) info.textContent = 'Arahkan kamera ke barcode';
        if (window.BarcodeDetector) {
            try {
                window.BarcodeDetector.getSupportedFormats().then(list => {
                    const ok = Array.isArray(list) && list.some(f => /ean|upc|code|qr/i.test(f));
                    AK.cam.detector = ok ? new window.BarcodeDetector() : null;
                }).catch(() => { AK.cam.detector = null; });
            } catch (e) { AK.cam.detector = null; }
        }
        akScanLoop();
    }).catch(err => {
        const name = (err && err.name) || '';
        let msg = 'Kamera tidak bisa dibuka — pakai foto atau ketik manual';
        if (name === 'NotAllowedError' || name === 'SecurityError') msg = 'Izin kamera ditolak — pakai foto atau ketik manual';
        else if (name === 'NotFoundError' || name === 'OverconstrainedError') msg = 'Kamera tidak ditemukan — pakai foto atau ketik manual';
        else if (name === 'NotReadableError' || name === 'AbortError') msg = 'Kamera sedang dipakai aplikasi lain — tutup lalu coba lagi';
        const info = akEl('ak-scan-cam-info');
        if (info) info.textContent = msg;
        akNotify(msg);
        AK.cam.pending = false;
    });
}

function akScanLoop() {
    const video = akEl('ak-scan-video');
    if (!video || !AK.cam.stream) return;
    if (AK.cam.detector && video.readyState >= 2) {
        AK.cam.detector.detect(video).then(codes => {
            if (codes && codes.length) {
                const value = codes[0].rawValue || '';
                if (value) akOnFrameCode(value);
            }
        }).catch(() => {});
    }
    const code = akDecodeFromCanvas(video, 900);
    if (code) akOnFrameCode(code);
    AK.cam.timer = setTimeout(akScanLoop, 320);
}

function akScanFromPhoto(event) {
    const file = event && event.target && event.target.files && event.target.files[0];
    if (!file) return;
    const info = akEl('ak-scan-cam-info');
    if (info) info.textContent = 'Membaca barcode dari foto…';
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
        try {
            const code = akDecodeFromCanvas(img, 1600);
            if (code) {
                if (info) info.textContent = 'Barcode terbaca: ' + code;
                akOnFrameCode(code);
            } else if (info) {
                info.textContent = 'Barcode tidak terbaca dari foto — coba lebih dekat/terang, atau ketik manual';
            }
        } finally {
            URL.revokeObjectURL(url);
            if (event.target) event.target.value = '';
        }
    };
    img.onerror = () => {
        if (info) info.textContent = 'Foto tidak bisa dibaca';
        URL.revokeObjectURL(url);
        if (event.target) event.target.value = '';
    };
    img.src = url;
}

function akOnFrameCode(code) {
    if (!code) return;
    const now = Date.now();
    // Cegah kiriman ganda karena kamera membaca kode yang sama berkali-kali.
    if (AK.cam.last === code && now - AK.cam.lastAt < 2500) return;
    if (AK.cam.mode === 'pair') {
        // Mode QR pairing: hanya menerima QR AmanahKu. Barcode produk TIDAK ditolak,
        // hanya diarahkan ke mode produk (tombol di layar).
        if (/^amanahku:\/\/pair/i.test(String(code))) {
            akApplyPairUri(code);
        } else {
            akTawarkanSebagaiBarang(code);
        }
        return;
    }
    AK.cam.last = code;
    AK.cam.lastAt = now;
    const input = akEl('ak-scan-manual');
    if (input) input.value = code;
    akScanCamera(false);          // hentikan kamera supaya form bisa diisi tenang
    akScanFormBuka(code);         // FORM dulu, kirim setelah nama & stok diisi
}

/** Barcode produk terbaca di layar QR pairing: tawarkan pindai sebagai barang. */
function akTawarkanSebagaiBarang(code) {
    const box = akEl('ak-pair-hint');
    const safe = akEsc(code);
    if (box) {
        box.className = 'rounded-2xl p-4 border bg-indigo-50 border-indigo-200 text-indigo-900';
        box.innerHTML = '<p class="text-[10px] font-bold uppercase tracking-wider">Barcode produk terbaca</p>' +
            '<p class="text-lg font-extrabold font-mono mt-1">' + safe + '</p>' +
            '<p class="text-[11px] mt-1">Ini barcode barang (' + akBarcodeFormat(code) + '), bukan QR pairing. Ingin memindainya sebagai barang?</p>' +
            '<button onclick="akPindaiSebagaiBarang(\'' + akEsc(code) + '\')" class="mt-2 w-full py-2.5 rounded-xl bg-indigo-600 text-white text-[11px] font-bold tap-scale">Pindai sebagai Barang</button>';
        box.classList.remove('hidden');
    }
}

function akPindaiSebagaiBarang(code) {
    AK.cam.mode = 'product';
    AK.cam.last = '';
    const box = akEl('ak-pair-hint');
    if (box) box.classList.add('hidden');
    akGo('scan');
    akScanFormBuka(String(code || ''));
}

/* ------------------------------------------------ server lokal di HP ini */
function akServerPlugin() {
    try {
        const cap = window.Capacitor;
        if (!cap) return null;
        if (cap.Plugins && cap.Plugins.AkLocalServer) return cap.Plugins.AkLocalServer;
        // Capacitor 6: plugin Java kustom bisa diambil lewat registerPlugin.
        if (typeof cap.registerPlugin === 'function') {
            const proxy = cap.registerPlugin('AkLocalServer');
            if (proxy && typeof proxy.start === 'function') return proxy;
        }
    } catch (e) { /* bukan APK */ }
    return null;
}

/* ------------------------------- panel server (nyata, bukan hiasan) */
function akSrvEls(name) {
    return Array.prototype.slice.call(document.querySelectorAll('[data-srv="' + name + '"]'));
}
function akSrvSet(name, text) {
    akSrvEls(name).forEach(el => { el.textContent = text; });
}
function akRoomTersimpan() {
    try {
        const raw = localStorage.getItem('amanahku.pair.v1');
        const o = raw ? JSON.parse(raw) : null;
        return (o && o.room) || '';
    } catch (e) { return ''; }
}

function akServerPanelHtml() {
    const native = !!akServerPlugin();
    const judul = native ? 'Server Lokal HP Ini' : 'Server Lokal Workshop';
    const sub = native
        ? 'HP ini menjadi host untuk HP Scanner lewat Wi-Fi / hotspot yang sama. Tanpa internet.'
        : 'Halaman ini klien. Server berjalan di HP Operator — data, scan, dan chat memakai satu database yang sama.';
    return '<div class="space-y-3">' +
        '<div class="flex items-start justify-between gap-3">' +
            '<div class="min-w-0">' +
                '<h4 class="text-xs font-extrabold text-zinc-900">' + judul + '</h4>' +
                '<p class="text-[10px] text-zinc-500 mt-0.5 leading-relaxed">' + sub + '</p>' +
            '</div>' +
            '<span data-srv="pill" class="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-zinc-200 text-zinc-600 shrink-0">STOPPED</span>' +
        '</div>' +
        '<div class="grid grid-cols-2 gap-2 text-[11px]">' +
            '<div class="rounded-xl bg-white border border-zinc-200 p-2.5"><p class="text-[9px] font-bold uppercase tracking-wider text-zinc-400">Status</p><p data-srv="status" class="font-extrabold text-zinc-900">STOPPED</p></div>' +
            '<div class="rounded-xl bg-white border border-zinc-200 p-2.5"><p class="text-[9px] font-bold uppercase tracking-wider text-zinc-400">Port</p><p data-srv="port" class="font-extrabold text-zinc-900">8787</p></div>' +
            '<div class="col-span-2 rounded-xl bg-white border border-zinc-200 p-2.5">' +
                '<p class="text-[9px] font-bold uppercase tracking-wider text-zinc-400">Alamat untuk PC / HP lain</p>' +
                '<p data-srv="ip" class="font-mono font-bold text-zinc-900 break-all">—</p>' +
                '<div data-srv="iplist" class="mt-1.5 space-y-1.5"></div>' +
            '</div>' +
            '<div class="col-span-2 rounded-xl bg-white border border-zinc-200 p-2.5"><p class="text-[9px] font-bold uppercase tracking-wider text-zinc-400">Room ID (otomatis)</p><p data-srv="room" class="font-extrabold tracking-wider text-zinc-900">—</p></div>' +
            '<div class="col-span-2 rounded-xl bg-white border border-zinc-200 p-2.5"><p class="text-[9px] font-bold uppercase tracking-wider text-zinc-400">HP terhubung</p><p data-srv="clients" class="font-extrabold text-zinc-900">0</p></div>' +
            '<div class="col-span-2 rounded-xl bg-white border border-zinc-200 p-2.5">' +
                '<p class="text-[9px] font-bold uppercase tracking-wider text-zinc-400">Perangkat yang sampai ke server (10 menit)</p>' +
                '<div data-srv="devices" class="mt-1 space-y-1"><p class="text-[10px] text-zinc-500">—</p></div>' +
            '</div>' +
        '</div>' +
        '<div class="grid grid-cols-2 gap-2">' +
            '<button type="button" data-srv="start" onclick="akStartLocalServer(false)" class="py-3 rounded-xl bg-emerald-600 text-white text-[11px] font-extrabold tap-scale">START SERVER</button>' +
            '<button type="button" data-srv="stop" onclick="akStopLocalServer()" class="py-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-extrabold tap-scale">STOP SERVER</button>' +
        '</div>' +
        '<div class="grid grid-cols-2 gap-2">' +
            '<button type="button" onclick="akShowPairQr()" class="py-2.5 rounded-xl border border-zinc-300 text-zinc-800 text-[11px] font-bold tap-scale">QR HP Scanner</button>' +
            '<button type="button" onclick="akShowWebQr()" class="py-2.5 rounded-xl border border-zinc-300 text-zinc-800 text-[11px] font-bold tap-scale">QR Alamat Web</button>' +
            '<button type="button" onclick="akBukaAlamatWeb()" class="py-2.5 rounded-xl border border-zinc-300 text-zinc-800 text-[11px] font-bold tap-scale">Buka di HP Ini</button>' +
            '<button type="button" onclick="akCariServerOtomatis({silent:false})" class="py-2.5 rounded-xl border border-zinc-300 text-zinc-800 text-[11px] font-bold tap-scale">Cari Server</button>' +
        '</div>' +
        '<div class="grid grid-cols-2 gap-2">' +
            '<button type="button" onclick="akServerDiagnose()" class="py-2 rounded-xl border border-zinc-200 text-[10px] font-bold text-zinc-600 tap-scale">Periksa Server</button>' +
            '<button type="button" onclick="akSheetBantuanPc()" class="py-2 rounded-xl border border-amber-200 bg-amber-50 text-[10px] font-bold text-amber-800 tap-scale">PC Tidak Bisa Masuk?</button>' +
        '</div>' +
        '<p data-srv="hint" class="text-[10px] text-zinc-500 leading-relaxed"></p>' +
    '</div>';
}

function akMountServerPanels() {
    ['ak-settings-server', 'ak-server-card'].forEach(id => {
        const box = akEl(id);
        if (!box) return;
        if (!box.getAttribute('data-mounted')) {
            box.innerHTML = akServerPanelHtml();
            box.setAttribute('data-mounted', '1');
        }
        box.classList.remove('hidden');
    });
    akRenderServerPanel(AK.serverStatus || null);
    // Status (RUNNING/STOPPED, IP, jumlah HP) diperbarui sendiri tiap 5 detik.
    if (!AK.srvTimer) {
        AK.srvTimer = setInterval(() => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            if (akServerPlugin()) akRefreshServerStatus();
        }, 5000);
    }
}

/* Alamat LAN berlabel: Wi-Fi / hotspot / USB. Dipakai panel + QR + tombol buka browser. */
const AK_IP_LABEL = { wifi: 'Wi-Fi', hotspot: 'Hotspot HP', usb: 'USB / Tethering', seluler: 'Data seluler', lain: 'Jaringan' };

function akDaftarAlamat(st) {
    const port = (st && st.port) || AK.localPort || 8787;
    let list = [];
    try { list = JSON.parse((st && st.ipList) || '[]'); } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    if (!list.length) {
        const ips = String((st && st.ips) || '').split(',').map(x => x.trim()).filter(Boolean);
        list = ips.map(ip => ({ ip, kind: 'lain', iface: '' }));
    }
    return list
        .filter(x => x && x.ip && x.kind !== 'seluler')
        .map(x => Object.assign({}, x, { url: 'http://' + x.ip + ':' + port, label: AK_IP_LABEL[x.kind] || AK_IP_LABEL.lain }));
}

/** Alamat yang paling mungkin dipakai perangkat lain: Wi-Fi dulu, lalu hotspot. */
function akAlamatUtama(st) {
    const list = akDaftarAlamat(st);
    const wifi = list.find(x => x.kind === 'wifi');
    const hotspot = list.find(x => x.kind === 'hotspot');
    const pilih = wifi || hotspot || list[0] || null;
    return pilih || { url: 'http://127.0.0.1:' + (((st && st.port) || AK.localPort || 8787)), label: 'HP ini', ip: '127.0.0.1' };
}

function akSalinTeks(text, label) {
    const isi = String(text || '');
    const nama = label || 'Alamat';
    try {
        if (window.Android && typeof window.Android.copyText === 'function') {
            window.Android.copyText(isi);
            akNotify(nama + ' disalin');
            return true;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(isi).then(() => akNotify(nama + ' disalin')).catch(() => {});
            return true;
        }
    } catch (e) {}
    akNotify(nama + ': ' + isi);
    return false;
}

/** Tombol "Salin Kode": menyalin barcode agar bisa ditempel di chat/catatan. */
function akSalinKode(kode) {
    return akSalinTeks(kode, 'Kode');
}

/** Buka alamat di browser: APK memakai Intent native, browser memakai tab baru. */
function akBukaAlamat(url) {
    const target = String(url || '').trim();
    if (!target) return false;
    try {
        if (window.Android && typeof window.Android.openUrl === 'function' && window.Android.openUrl(target)) return true;
    } catch (e) {}
    try {
        const w = window.open(target, '_blank');
        if (w) return true;
    } catch (e) {}
    akSalinTeks(target);
    akNotify('Buka alamat ini di browser: ' + target);
    return false;
}

function akBukaAlamatWeb() {
    const alamat = akAlamatUtama(AK.serverStatus);
    akBukaAlamat(alamat.url);
}

/** QR berisi alamat web — dipindai dari PC/HP lain untuk langsung membuka aplikasi. */
function akShowWebQr() {
    const alamat = akAlamatUtama(AK.serverStatus);
    const list = akDaftarAlamat(AK.serverStatus);
    let svg = '';
    try { svg = window.AKQR.svg(alamat.url, { quiet: 2 }); }
    catch (e) { svg = '<p class="text-xs text-rose-600">Gagal membuat QR: ' + akEsc(e.message) + '</p>'; }
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">Buka di PC / HP lain</h3>' +
        '<p class="text-xs text-zinc-500 mb-3 leading-relaxed">Pindai QR ini dengan kamera HP lain, atau ketik alamatnya di Chrome/Edge. Perangkat harus tersambung ke <b>Wi-Fi/hotspot yang sama</b>.</p>' +
        '<div class="mx-auto w-56 h-56 rounded-2xl bg-white border border-zinc-200 p-2">' + svg + '</div>' +
        '<p class="mt-3 text-center text-sm font-extrabold font-mono text-zinc-900 break-all">' + akEsc(alamat.url) + '</p>' +
        '<p class="text-center text-[10px] text-zinc-500">lewat ' + akEsc(alamat.label) + (alamat.ip ? ' · ' + akEsc(alamat.ip) : '') + '</p>' +
        (list.length > 1
            ? '<div class="mt-3 space-y-1.5">' + list.map(a =>
                '<button onclick="akSalinTeks(\'' + akEsc(a.url) + '\')" class="w-full flex items-center justify-between gap-2 rounded-xl border border-zinc-200 px-3 py-2 text-left tap-scale">' +
                '<span class="text-[11px] font-bold text-zinc-700">' + akEsc(a.label) + '</span>' +
                '<span class="text-[11px] font-mono text-zinc-500">' + akEsc(a.url.replace('http://', '')) + '</span></button>').join('') + '</div>'
            : '') +
        '<div class="mt-3 grid grid-cols-2 gap-2">' +
        '<button onclick="akSalinTeks(\'' + akEsc(alamat.url) + '\')" class="py-2.5 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-800 tap-scale">Salin Alamat</button>' +
        '<button onclick="akBukaAlamat(\'' + akEsc(alamat.url) + '\')" class="py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold tap-scale">Buka di HP Ini</button>' +
        '</div>' +
        '<p class="mt-3 text-[10px] text-amber-700 leading-relaxed">Muncul <b>“Situs tidak dapat dijangkau / ERR_ADDRESS_UNREACHABLE”</b>? Berarti perangkat itu belum satu jaringan — sambungkan ke Wi-Fi/hotspot yang sama, atau buka hotspot dari HP ini lalu pakai alamat <b>Hotspot HP</b>.</p>' +
        '<button onclick="akSheetClose()" class="mt-3 w-full py-3 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Tutup</button>');
}

/* Daftar perangkat yang menghubungi server: string JSON dari plugin, array dari Node. */
function akDaftarPerangkat(st) {
    let list = (st && st.devices) || [];
    if (typeof list === 'string') {
        try { list = JSON.parse(list || '[]'); } catch (e) { list = []; }
    }
    return Array.isArray(list) ? list : [];
}

function akWaktuLalu(ms) {
    const d = Math.max(0, Date.now() - (Number(ms) || 0));
    if (d < 5000) return 'baru saja';
    if (d < 60000) return Math.round(d / 1000) + ' dtk lalu';
    if (d < 3600000) return Math.round(d / 60000) + ' mnt lalu';
    return Math.round(d / 3600000) + ' jam lalu';
}

/* Panduan praktis saat PC/laptop tidak bisa membuka alamat server. */
function akSheetBantuanPc() {
    const alamat = akAlamatUtama(AK.serverStatus);
    const langkah = [
        ['1. Kabel USB (paling ampuh, tanpa internet)', 'Colok kabel data HP ke PC → Pengaturan HP → <b>Hotspot &amp; Tethering</b> → nyalakan <b>Tethering USB</b>. Di panel ini akan muncul alamat berlabel <b>USB / Tethering</b>; buka alamat itu di Chrome/Edge PC.'],
        ['2. Hotspot dari PC (kebalikan)', 'Di Windows: Pengaturan → Jaringan &amp; Internet → <b>Hotspot seluler</b> → nyalakan. Sambungkan Wi-Fi HP ke hotspot PC itu, lalu pakai alamat berlabel <b>Wi-Fi</b>.'],
        ['3. Hotspot HP: pakai 2,4 GHz', 'Setelan hotspot HP: band <b>2,4 GHz</b>, keamanan <b>WPA2</b>, dan matikan <b>AP isolation / klien terisolasi</b>. PC yang terhubung 5 GHz-only atau WPA3 sering gagal dapat IP.'],
        ['4. Cek di Windows', 'Buka <b>cmd</b> → <code>ipconfig</code>. Kartu Wi-Fi harus dapat IP <b>192.168.x.x</b> (bukan 169.254.x.x). Lalu <code>ping IP-HP</code>. Matikan VPN dan firewall profil publik.'],
        ['5. Sudah sampai server?', 'Buka alamatnya di PC, lalu lihat daftar <b>Perangkat yang sampai ke server</b> di panel. Kalau IP PC muncul di situ, jaringan sudah benar — sisanya soal login. Kalau tetap kosong, PC belum menjangkau server.']
    ];
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900">PC Tidak Bisa Masuk?</h3>' +
        '<p class="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">Penyebab tersering: PC dan HP tidak benar-benar satu jaringan. Coba berurutan dari atas.</p>' +
        '<div class="mt-3 space-y-2">' + langkah.map(l =>
            '<div class="rounded-xl border border-zinc-200 p-2.5">' +
            '<p class="text-[11px] font-extrabold text-zinc-900">' + l[0] + '</p>' +
            '<p class="text-[10px] text-zinc-600 mt-0.5 leading-relaxed">' + l[1] + '</p></div>').join('') + '</div>' +
        '<div class="mt-3 rounded-xl bg-amber-50 border border-amber-200 p-2.5">' +
        '<p class="text-[10px] text-amber-800 leading-relaxed"><b>Tunnel (ngrok/Cloudflare) tidak dipakai:</b> butuh internet di HP + layanan relay di luar, jadi melanggar syarat “tanpa internet/VPS” dan tidak bisa jalan di dalam APK ini.</p></div>' +
        '<p class="mt-2 text-[10px] text-zinc-500">Alamat HP ini sekarang: <b class="font-mono">' + akEsc(alamat.url) + '</b> (' + akEsc(alamat.label) + ')</p>' +
        '<div class="mt-3 grid grid-cols-2 gap-2">' +
        '<button onclick="akSalinTeks(\'' + akEsc(alamat.url) + '\')" class="py-2.5 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-800 tap-scale">Salin Alamat</button>' +
        '<button onclick="akShowWebQr()" class="py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold tap-scale">QR Alamat Web</button>' +
        '</div>' +
        '<button onclick="akSheetClose()" class="mt-2 w-full py-3 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Tutup</button>');
}

function akRenderServerPanel(status) {
    const plugin = akServerPlugin();
    const st = status || AK.serverStatus || null;
    const running = !!(st && st.running);
    const port = (st && st.port) || AK.localPort || 8787;
    const ips = String((st && st.ips) || '').split(',').map(x => x.trim()).filter(Boolean);
    if (st) AK.serverStatus = st;
    akSrvSet('pill', running ? 'RUNNING' : 'STOPPED');
    akSrvEls('pill').forEach(el => {
        el.className = 'px-2.5 py-1 rounded-full text-[10px] font-extrabold shrink-0 ' +
            (running ? 'bg-emerald-100 text-emerald-700' : 'bg-zinc-200 text-zinc-600');
    });
    akSrvSet('status', running ? 'RUNNING' : 'STOPPED');
    akSrvEls('status').forEach(el => { el.className = 'font-extrabold ' + (running ? 'text-emerald-600' : 'text-zinc-900'); });
    akSrvSet('port', String(port));
    akSrvSet('ip', ips.length ? ips.map(ip => ip + ':' + port).join('   ·   ') : (running ? 'mencari IP…' : '—'));
    // Daftar berlabel + tombol buka/salin per alamat (Wi-Fi vs hotspot).
    const daftar = akDaftarAlamat(st);
    akSrvEls('iplist').forEach(box => {
        if (!running || !daftar.length) {
            box.innerHTML = '<p class="text-[10px] text-zinc-500">' + (running ? 'Mencari alamat jaringan…' : 'Nyalakan server untuk melihat alamat.') + '</p>';
            return;
        }
        box.innerHTML = daftar.map(a =>
            '<div class="flex items-center gap-2">' +
            '<span class="shrink-0 px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[9px] font-extrabold uppercase border border-emerald-200">' + akEsc(a.label) + '</span>' +
            '<span class="min-w-0 flex-1 font-mono text-[11px] font-bold text-zinc-800 truncate">' + akEsc(a.url.replace('http://', '')) + '</span>' +
            '<button onclick="akSalinTeks(\'' + akEsc(a.url) + '\')" class="shrink-0 px-2 py-1 rounded-lg border border-zinc-200 text-[10px] font-bold text-zinc-700 tap-scale">Salin</button>' +
            '</div>').join('');
    });
    akSrvSet('room', (AK.workspace && AK.workspace.room) || akRoomTersimpan() || '—');
    akSrvSet('clients', String((st && st.clients) || 0));
    const perangkat = akDaftarPerangkat(st);
    akSrvEls('devices').forEach(box => {
        if (!perangkat.length) {
            box.innerHTML = '<p class="text-[10px] text-amber-700 leading-relaxed">Belum ada perangkat lain. Buka alamat di atas dari PC — bila daftar ini tetap kosong, PC belum sampai ke server (masalah jaringan, bukan login).</p>';
            return;
        }
        box.innerHTML = perangkat.map(d =>
            '<div class="flex items-center justify-between gap-2">' +
            '<span class="font-mono font-bold text-[11px] text-zinc-800 truncate">' + akEsc(d.ip || '?') + '</span>' +
            '<span class="shrink-0 text-[9px] font-bold ' + (d.self ? 'text-emerald-600' : 'text-zinc-500') + '">' +
            (d.self ? 'HP ini' : akEsc(akWaktuLalu(d.last))) + '</span>' +
            '</div>').join('');
    });
    akSrvEls('start').forEach(el => {
        el.disabled = running || !plugin;
        el.classList.toggle('opacity-40', running || !plugin);
    });
    akSrvEls('stop').forEach(el => {
        el.disabled = !running;
        el.classList.toggle('opacity-40', !running);
    });
    let hint;
    if (!plugin) {
        // Browser PC/laptop: server tetap di HP Operator, jadi panel menjelaskan alamat akses.
        const asal = (function () {
            try { return window.location && /^https?:$/.test(location.protocol) ? location.origin : ''; } catch (e) { return ''; }
        })();
        const nyambung = AK.client && AK.client.state === 'online';
        akSrvSet('status', nyambung ? 'TERHUBUNG' : 'OFFLINE');
        akSrvSet('pill', nyambung ? 'TERHUBUNG' : 'OFFLINE');
        if (asal) akSrvSet('ip', asal);
        hint = 'Ini perangkat klien (browser PC/laptop). START/STOP server hanya di APK HP Operator — '
            + 'semua perangkat memakai satu database di sana.'
            + (asal ? ' Buka alamat yang sama di perangkat lain: ' + asal : '');
    } else if (running) {
        const utama = akAlamatUtama(st);
        hint = 'Server berjalan di port ' + port + '. Dari PC/HP lain buka ' + utama.url + ' (' + utama.label + ') — perangkat harus di Wi-Fi/hotspot yang sama, bukan data seluler.'
            + ' Jika muncul “Situs tidak dapat dijangkau”, pilih alamat sesuai jaringan yang dipakai (Wi-Fi vs Hotspot HP).';
        if (st && st.error) hint += ' Catatan: ' + st.error;
    } else {
        hint = 'Tekan START SERVER untuk membuka port ' + port + ' di HP ini. Jika port terpakai, aplikasi mencoba 8790/8791/8792.';
        if (AK.user && AK.user.role !== 'OWNER') {
            hint += ' Catatan: HP ini bukan Owner — biasanya cukup HP Owner yang menjadi server, HP ini tinggal menyambung.';
        }
    }
    akSrvSet('hint', hint);
}

async function akServerDiagnose() {
    const plugin = akServerPlugin();
    const box = akEl('ak-server-diagnose');
    if (!plugin) { akNotify('Bukan APK — server native tidak tersedia'); return; }
    akNotify('Memeriksa server…');
    let status = await akRefreshServerStatus();
    if (!status || !status.running) status = await akStartLocalServer(true);
    if (!status || !status.running) { akNotify('Server gagal dinyalakan: ' + ((status && status.error) || 'port terpakai')); return; }
    const port = status.port || 8787;
    const res = await plugin.request({ baseUrl: 'http://127.0.0.1:' + port, method: 'GET', path: '/api/status', token: '' });
    let info = null;
    try { info = JSON.parse(res.body || '{}'); } catch (e) {}
    const ok = res.status === 200 && info && info.ok;
    akNotify(ok
        ? 'Server menjawab di port ' + port + ' · room ' + (info.room || '—') + ' · ' + (info.online || 0) + ' online'
        : 'Server tidak menjawab (' + (res.error || ('HTTP ' + res.status)) + ')');
    if (box) box.textContent = ok ? 'OK: ' + JSON.stringify(info).slice(0, 160) : 'GAGAL: ' + (res.error || res.status);
    return ok;
}

async function akRefreshServerStatus() {
    const plugin = akServerPlugin();
    if (!plugin) { akNotify('Server lokal hanya tersedia di APK Android'); return null; }
    try {
        const status = await plugin.status();
        AK.serverStatus = status;
        akRenderServerPanel(status);
        return status;
    } catch (e) {
        akNotify('Gagal membaca status server: ' + (e.message || e));
        return null;
    }
}

const AK_SERVER_PORTS = [8787, 8790, 8791, 8792];

function akAnnounceServer() {
    const plugin = akServerPlugin();
    if (!plugin || !plugin.announce) return;
    const ws = AK.workspace || {};
    try {
        plugin.announce({ room: ws.room || '', name: ws.name || '' }).catch(() => {});
    } catch (e) { /* diabaikan: penemuan otomatis hanya pelengkap */ }
}

async function akStartLocalServer(silent) {
    const plugin = akServerPlugin();
    if (!plugin) { if (!silent) akNotify('Hanya di APK Android'); return null; }
    let last = null;
    for (const port of AK_SERVER_PORTS) {
        try {
            const status = await plugin.start({ port });
            last = status;
            if (status && status.running) {
                AK.serverStatus = status;
                AK.localPort = status.port || port;
                // HP ini servernya sendiri → arahkan klien ke localhost port yang berhasil.
                AK.client.setBaseUrl('http://127.0.0.1:' + AK.localPort);
                akRenderServerPanel(status);
                akAnnounceServer();
                if (!silent) akNotify('Server aktif di port ' + AK.localPort);
                return status;
            }
        } catch (e) { last = null; }
    }
    akRenderServerPanel(last);
    if (!silent) akNotify('Server gagal dinyalakan: ' + ((last && last.error) || 'semua port terpakai'));
    return last;
}

/* ------------------------------------------- penemuan server otomatis */
function akDiscoverRow() { return akEl('ak-discover-info'); }

async function akDiscoverServers(timeoutMs) {
    const plugin = akServerPlugin();
    if (!plugin || !plugin.discover) return [];
    try {
        const res = await plugin.discover({ timeout: timeoutMs || 2000 });
        const list = JSON.parse((res && res.servers) || '[]');
        return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
}

function akStopCariServer() {
    if (AK.discoverTimer) {
        clearInterval(AK.discoverTimer);
        AK.discoverTimer = null;
    }
}

function akJadwalkanCariServer() {
    if (!akServerPlugin() || AK.discoverTimer) return;
    AK.discoverTimer = setInterval(async () => {
        if (AK.server) { akStopCariServer(); return; }
        if (AK.discovering) return;
        AK.discovering = true;
        try {
            await akCariServerOtomatis({ silent: true, timeout: 1500, fromLoop: true });
        } finally {
            AK.discovering = false;
        }
    }, 7000);
}

/**
 * Cari server di LAN dan sambungkan otomatis — pengguna tidak perlu mengetik IP.
 * Bila lebih dari satu server, yang Room ID-nya cocok dengan isian dipilih.
 */
async function akCariServerOtomatis(opts) {
    opts = opts || {};
    const plugin = akServerPlugin();
    const info = akDiscoverRow();
    if (!plugin || !plugin.discover) {
        if (info && !opts.silent) {
            info.classList.remove('hidden');
            info.textContent = 'Pencarian otomatis hanya tersedia di APK Android.';
        }
        return [];
    }
    if (info) {
        info.classList.remove('hidden');
        info.className = 'text-[11px] font-semibold text-zinc-500 mt-2';
        info.textContent = 'Mencari server di jaringan…';
    }
    AK.discoverTriedAt = Date.now();
    const list = await akDiscoverServers(opts.timeout || 2000);
    AK.discovered = list;
    if (!list.length) {
        if (info) info.textContent = 'Belum ada server. Pastikan HP Operator menyalakan server dan Wi-Fi/hotspot-nya sama.';
        return [];
    }
    const roomField = akEl('ak-join-room');
    const typedRoom = ((roomField && roomField.value) || '').trim().toUpperCase();
    const pick = list.find(s => typedRoom && String(s.room || '').toUpperCase() === typedRoom) || list[0];
    if (roomField && !roomField.value && pick.room) roomField.value = pick.room;
    const changed = AK.client.baseUrl !== pick.http;
    AK.client.setBaseUrl(pick.http);
    if (info) {
        info.className = 'text-[11px] font-semibold text-emerald-700 mt-2';
        info.textContent = 'Tersambung otomatis: ' + pick.http +
            (pick.name ? ' · ' + pick.name : '') + (pick.room ? ' · ' + pick.room : '');
    }
    akRenderLoginInfo();
    if (changed || !opts.fromLoop) akBoot();
    if (!opts.silent) akNotify('Server ditemukan: ' + pick.http);
    return list;
}

async function akStopLocalServer() {
    const plugin = akServerPlugin();
    if (!plugin) return null;
    try {
        const status = await plugin.stop();
        AK.serverStatus = status;
        akRenderServerPanel(status);
        akNotify('Server lokal dihentikan');
        return status;
    } catch (e) {
        akNotify('Gagal menghentikan server');
        return null;
    }
}

/* --------------------------------------------------------- QR pairing */
function akSimpanPinRuang(room, pin) {
    try { localStorage.setItem('amanahku.pair.v1', JSON.stringify({ room, pin, at: Date.now() })); } catch (e) {}
}

function akPinRuang() {
    try {
        const raw = localStorage.getItem('amanahku.pair.v1');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.pin) return null;
        return parsed;
    } catch (e) { return null; }
}

function akShowPairHelp() {
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">Minta undangan</h3>' +
        '<p class="text-xs text-zinc-500 leading-relaxed">Hanya Owner/Operator yang bisa mengundang. Minta mereka membuka <b>Anggota → + Buat</b> lalu pindai QR yang muncul dengan HP ini.</p>' +
        '<button onclick="akSheetClose()" class="mt-3 w-full py-3 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Mengerti</button>');
}

async function akShowPairQr(inviteCode) {
    let pin = akPinRuang();
    if (!pin) {
        const typed = prompt('Masukkan PIN ruang (6 angka) untuk membuat QR pairing:');
        if (!typed) return;
        pin = { room: (AK.workspace && AK.workspace.room) || '', pin: typed.trim() };
        akSimpanPinRuang(pin.room, pin.pin);
    }
    const room = (AK.workspace && AK.workspace.room) || pin.room;
    let code = inviteCode || (AK.invites[0] && AK.invites[0].code) || '';
    // Undangan dibuat otomatis supaya QR langsung bisa dipakai (sekali pakai, 24 jam).
    if (!code && AK.user && (AK.user.role === 'OWNER' || AK.user.role === 'OPERATOR')) {
        try {
            const inv = await AK.client.request('POST', '/api/invites', { role: 'SCANNER', ttlHours: 24, maxUses: 1 });
            if (inv.status === 200 && inv.json && inv.json.invite) {
                code = inv.json.invite.code;
                if (typeof akLoadInvites === 'function') akLoadInvites();
            }
        } catch (e) { /* tetap tampilkan QR tanpa kode undangan */ }
    }
    // Alamat yang ditulis di QR harus IP LAN HP ini, bukan 127.0.0.1.
    const st = AK.serverStatus || null;
    const port = (st && st.port) || AK.localPort || 8787;
    const ips = String((st && st.ips) || '').split(',').map(x => x.trim()).filter(Boolean);
    const host = (ips.length ? ips[0] : '') ? ips[0] + ':' + port : '';
    const uri = AK.client.pairUri({ host, room, pin: pin.pin, invite: code });
    let svg = '';
    try { svg = window.AKQR.svg(uri, { quiet: 2 }); } catch (e) { svg = '<p class="text-xs text-rose-600">Gagal membuat QR: ' + akEsc(e.message) + '</p>'; }
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">Pairing HP Scanner</h3>' +
        '<p class="text-xs text-zinc-500 mb-3">Pindai QR ini dari HP Scanner (menu Masuk → Pindai QR). HP harus tersambung ke Wi-Fi/hotspot yang sama.</p>' +
        '<div class="mx-auto w-56 h-56 rounded-2xl bg-white border border-zinc-200 p-2">' + svg + '</div>' +
        '<div class="mt-3 grid grid-cols-2 gap-2 text-[11px]">' +
        '<div class="rounded-xl bg-zinc-50 border border-zinc-200 p-2.5"><p class="text-[9px] font-bold uppercase text-zinc-400">Room ID</p><p class="font-extrabold tracking-wider">' + akEsc(room) + '</p></div>' +
        '<div class="rounded-xl bg-zinc-50 border border-zinc-200 p-2.5"><p class="text-[9px] font-bold uppercase text-zinc-400">PIN</p><p class="font-extrabold tracking-[0.2em]">' + akEsc(pin.pin) + '</p></div>' +
        '</div>' +
        (code
            ? '<div class="mt-2 rounded-xl bg-emerald-50 border border-emerald-200 p-2.5"><p class="text-[9px] font-bold uppercase text-emerald-700">Kode undangan</p><p class="font-extrabold font-mono">' + akEsc(code) + '</p></div>'
            : '<p class="mt-2 text-[11px] text-amber-700">Belum ada kode undangan — buat dulu di menu Anggota.</p>') +
        '<p class="mt-2 text-[10px] text-zinc-400">Alamat di QR: ' + akEsc(host ? 'http://' + host : 'belum ada IP LAN — nyalakan server dulu') + '</p>' +
        '<button onclick="akSheetClose()" class="mt-3 w-full py-3 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Tutup</button>');
}

function akApplyPairUri(uri) {
    const text = String(uri || '');
    if (text.indexOf('amanahku://pair') !== 0) {
        akTawarkanSebagaiBarang(text);
        akNotify('Itu bukan QR pairing — bisa dipindai sebagai barang');
        return;
    }
    const query = text.split('?')[1] || '';
    const params = {};
    query.split('&').forEach(pair => {
        const [k, v] = pair.split('=');
        if (k) params[k] = decodeURIComponent(v || '');
    });
    if (params.h) {
        const base = 'http://' + params.h;
        AK.client.setBaseUrl(base);
    }
    if (akEl('ak-join-room') && params.r) akEl('ak-join-room').value = params.r;
    if (akEl('ak-join-pin') && params.n) akEl('ak-join-pin').value = params.n;
    if (akEl('ak-join-invite') && params.i) akEl('ak-join-invite').value = params.i;
    akScanCamera(false);
    akGo('login');
    akNotify('Data pairing terisi — lengkapi nama, username, dan password');
}

function akScanPairingQr() {
    akGo('login');
    AK.cam.mode = 'pair';
    const hint = akEl('ak-pair-hint');
    if (hint) {
        hint.className = 'rounded-2xl p-4 border bg-zinc-50 border-zinc-200 text-zinc-700';
        hint.innerHTML = '<p class="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Mode QR Pairing</p>' +
            '<p class="text-[11px] mt-1">Arahkan ke QR dari HP Operator. Barcode barang tidak akan diterima di layar ini — pindai barang di layar <b>Scanner</b>.</p>';
        hint.classList.remove('hidden');
    }
    akScanCamera(true, 'pair');
    akNotify('Arahkan kamera ke QR pairing di HP Operator');
}

async function akBuatUndangan() {
    const role = akIsOwner() ? (prompt('Role undangan: SCANNER atau OPERATOR', 'SCANNER') || 'SCANNER').toUpperCase() : 'SCANNER';
    if (role !== 'SCANNER' && role !== 'OPERATOR') { akNotify('Role hanya SCANNER atau OPERATOR'); return; }
    const r = await AK.client.request('POST', '/api/invites', { role, ttlHours: 48, maxUses: 1 });
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal membuat undangan'); return; }
    await akLoadInvites();
    akRenderMembersList();
    akShowPairQr(r.json.invite.code);
}

async function akRevokeInvite(code) {
    if (!confirm('Cabut undangan ' + code + '?')) return;
    await AK.client.request('DELETE', '/api/invites/' + encodeURIComponent(code));
    await akLoadInvites();
    akRenderMembersList();
}

/* ------------------------------------------------------ form barang */
function akSheetOpen(html) {
    const sheet = akEl('ak-sheet');
    const body = akEl('ak-sheet-body');
    if (!sheet || !body) return;
    // Tombol tutup SELALU ada (dulu beberapa sheet seperti "Kelola anggota" tidak punya
    // tombol apa pun sehingga pengguna terjebak di dalamnya).
    body.innerHTML =
        '<div class="flex items-center justify-end -mt-1 mb-1">' +
        '<button type="button" onclick="akSheetClose()" aria-label="Tutup" ' +
        'class="w-9 h-9 rounded-full bg-zinc-100 text-zinc-600 text-lg font-bold leading-none tap-scale">&times;</button>' +
        '</div>' + html;
    sheet.classList.remove('hidden');
    sheet.classList.add('flex');
    // Ketuk latar gelap = tutup (tidak menutup bila yang diketuk isi sheet).
    if (!sheet.getAttribute('data-bind-close')) {
        sheet.setAttribute('data-bind-close', '1');
        sheet.addEventListener('click', ev => { if (ev.target === sheet) akSheetClose(); });
    }
}

function akSheetClose() {
    const sheet = akEl('ak-sheet');
    if (!sheet) return;
    sheet.classList.add('hidden');
    sheet.classList.remove('flex');
}

function akOpenItemForm(opts) {
    const o = opts || {};
    if (!akIsOperator()) { akNotify('Hanya Operator yang boleh mengisi barang'); return; }
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">' + (o.id ? 'Ubah Barang' : 'Barang Baru') + '</h3>' +
        '<p class="text-xs text-zinc-500 mb-3">' + (o.scanId ? 'Diisi dari scan masuk — setelah disimpan status scan menjadi terdaftar.' : 'Lengkapi data barang.') + '</p>' +
        '<form onsubmit="akSaveItem(event)" class="space-y-2.5">' +
        '<input type="hidden" id="ak-item-id" value="' + akEsc(o.id || '') + '">' +
        '<input type="hidden" id="ak-item-scan" value="' + akEsc(o.scanId || '') + '">' +
        '<label class="block"><span class="text-[11px] font-semibold text-zinc-600">Barcode</span>' +
        '<input id="ak-item-barcode" value="' + akEsc(o.barcode || '') + '" ' + (o.id ? '' : '') + ' class="mt-1 w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono"></label>' +
        '<label class="block"><span class="text-[11px] font-semibold text-zinc-600">Nama barang</span>' +
        '<input id="ak-item-name" value="' + akEsc(o.name || '') + '" class="mt-1 w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm"></label>' +
        '<div class="grid grid-cols-2 gap-2">' +
        '<label class="block"><span class="text-[11px] font-semibold text-zinc-600">Kategori</span>' +
        '<input id="ak-item-category" value="' + akEsc(o.category || '') + '" class="mt-1 w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm"></label>' +
        '<label class="block"><span class="text-[11px] font-semibold text-zinc-600">Stok</span>' +
        '<input id="ak-item-stock" inputmode="numeric" value="' + (o.stock === undefined ? '0' : o.stock) + '" class="mt-1 w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm"></label>' +
        '</div>' +
        '<div class="grid grid-cols-2 gap-2">' +
        '<label class="block"><span class="text-[11px] font-semibold text-zinc-600">Harga beli</span>' +
        '<input id="ak-item-buy" inputmode="numeric" value="' + (o.buyPrice === undefined ? '' : o.buyPrice) + '" class="mt-1 w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm"></label>' +
        '<label class="block"><span class="text-[11px] font-semibold text-zinc-600">Harga jual</span>' +
        '<input id="ak-item-sell" inputmode="numeric" value="' + (o.sellPrice === undefined ? '' : o.sellPrice) + '" class="mt-1 w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm"></label>' +
        '</div>' +
        '<label class="block"><span class="text-[11px] font-semibold text-zinc-600">Foto barang (opsional)</span>' +
        '<input id="ak-item-photo" type="file" accept="image/*" onchange="akItemPhoto(event)" class="mt-1 w-full text-[11px]">' +
        '<div id="ak-item-photo-preview" class="mt-2"></div></label>' +
        '<p id="ak-item-error" class="text-[11px] font-semibold text-rose-600 hidden"></p>' +
        '<div class="grid grid-cols-2 gap-2 pt-1">' +
        '<button type="button" onclick="akSheetClose()" class="py-3 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700 tap-scale">Batal</button>' +
        '<button type="submit" class="py-3 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Simpan</button>' +
        '</div></form>');
    AK.itemPhoto = o.photo || null;
    if (o.photo) akEl('ak-item-photo-preview').innerHTML = '<img src="' + akEsc(o.photo) + '" class="w-20 h-20 object-cover rounded-xl border border-zinc-200">';
}

function akItemPhoto(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        const img = new Image();
        img.onload = () => {
            const scale = Math.min(1, 480 / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            AK.itemPhoto = canvas.toDataURL('image/jpeg', 0.7);
            const box = akEl('ak-item-photo-preview');
            if (box) box.innerHTML = '<img src="' + AK.itemPhoto + '" class="w-20 h-20 object-cover rounded-xl border border-zinc-200">';
        };
        img.src = reader.result;
    };
    reader.readAsDataURL(file);
}

async function akSaveItem(event) {
    if (event) event.preventDefault();
    const id = akEl('ak-item-id').value;
    const payload = {
        barcode: (akEl('ak-item-barcode').value || '').trim(),
        name: (akEl('ak-item-name').value || '').trim(),
        category: (akEl('ak-item-category').value || '').trim(),
        stock: Number(akEl('ak-item-stock').value || 0),
        buyPrice: Number(akEl('ak-item-buy').value || 0),
        sellPrice: Number(akEl('ak-item-sell').value || 0)
    };
    if (AK.itemPhoto) payload.photo = AK.itemPhoto;
    const err = akEl('ak-item-error');
    err.classList.add('hidden');
    const res = id
        ? await AK.client.request('PATCH', '/api/items/' + encodeURIComponent(id), payload)
        : await AK.client.request('POST', '/api/items', payload);
    if (res.status !== 200) {
        err.textContent = (res.json && res.json.message) || 'Gagal menyimpan barang';
        err.classList.remove('hidden');
        return;
    }
    const scanId = akEl('ak-item-scan').value;
    if (scanId) await AK.client.request('POST', '/api/scans/' + encodeURIComponent(scanId) + '/status', { status: 'registered' });
    akSheetClose();
    AK.itemPhoto = null;
    await akLoadItems();
    await akLoadScans();
    await akLoadStock();
    akRenderAll();
    akRenderInboxPage();
    akNotify('Barang disimpan');
}

async function akOpenItem(id) {
    const item = AK.items.find(i => i.id === id);
    if (!item) return;
    AK.itemDetail = item;
    akGo('item');
    const body = akEl('ak-item-body');
    body.innerHTML = '<div class="bg-white border border-zinc-200 rounded-2xl p-4 space-y-2">' +
        (item.photo ? '<img src="' + akEsc(item.photo) + '" class="w-full h-40 object-cover rounded-xl border border-zinc-200">' : '') +
        '<p class="text-lg font-extrabold text-zinc-900">' + akEsc(item.name) + '</p>' +
        '<p class="text-[11px] font-mono text-zinc-500">' + akEsc(item.barcode) + '</p>' +
        '<div class="grid grid-cols-3 gap-2 pt-1">' +
        '<div class="rounded-xl bg-zinc-50 p-2.5"><p class="text-[9px] font-bold uppercase text-zinc-400">Stok</p><p class="text-base font-extrabold">' + item.stock + '</p></div>' +
        '<div class="rounded-xl bg-zinc-50 p-2.5"><p class="text-[9px] font-bold uppercase text-zinc-400">Beli</p><p class="text-[11px] font-extrabold">' + akMoney(item.buyPrice) + '</p></div>' +
        '<div class="rounded-xl bg-zinc-50 p-2.5"><p class="text-[9px] font-bold uppercase text-zinc-400">Jual</p><p class="text-[11px] font-extrabold">' + akMoney(item.sellPrice) + '</p></div>' +
        '</div>' +
        (item.category ? '<p class="text-[11px] text-zinc-500">Kategori: ' + akEsc(item.category) + '</p>' : '') +
        '</div>' +
        (akIsOperator()
            ? '<div class="bg-white border border-zinc-200 rounded-2xl p-4 space-y-2.5">' +
              '<h3 class="text-sm font-extrabold text-zinc-900">Ubah Stok</h3>' +
              '<div class="flex gap-2">' +
              '<input id="ak-stock-delta" inputmode="numeric" placeholder="contoh: 5 atau -2" class="flex-1 px-3 py-2.5 rounded-xl border border-zinc-200 text-sm">' +
              '<button onclick="akStockChange()" class="px-4 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Simpan</button>' +
              '</div>' +
              '<p class="text-[10px] text-zinc-400">Scan ulang tidak mengubah stok — stok hanya berubah dari form ini.</p>' +
              '<div class="flex gap-2 pt-1">' +
              '<button onclick="akOpenItemForm(' + JSON.stringify(item).replace(/"/g, '&quot;') + ')" class="flex-1 py-2.5 rounded-xl border border-zinc-200 text-xs font-bold tap-scale">Ubah Data</button>' +
              '<button onclick="akDeleteItem(\'' + akEsc(item.id) + '\')" class="px-3 py-2.5 rounded-xl border border-rose-200 text-rose-600 text-xs font-bold tap-scale">Hapus</button>' +
              '</div></div>'
            : '') +
        '<div class="bg-white border border-zinc-200 rounded-2xl p-4"><h3 class="text-sm font-extrabold text-zinc-900 mb-2">Riwayat Stok</h3>' +
        '<div id="ak-item-stock-log" class="space-y-1.5"><p class="text-[11px] text-zinc-500">Memuat…</p></div></div>';
    if (akIsOperator()) {
        const r = await AK.client.request('GET', '/api/stock-log?itemId=' + encodeURIComponent(item.id));
        const box = akEl('ak-item-stock-log');
        if (box) {
            const rows = (r.json && r.json.log) || [];
            box.innerHTML = rows.length ? rows.map(row =>
                '<div class="flex items-center justify-between text-[11px]">' +
                '<span class="text-zinc-600">' + akAgo(row.at) + ' · ' + akEsc(row.reason) + ' · ' + akEsc(row.actor) + '</span>' +
                '<span class="font-bold ' + (row.delta > 0 ? 'text-emerald-600' : 'text-rose-600') + '">' + (row.delta > 0 ? '+' : '') + row.delta + ' → ' + row.after + '</span>' +
                '</div>').join('') : '<p class="text-[11px] text-zinc-500">Belum ada perubahan.</p>';
        }
    }
}

async function akStockChange() {
    const input = akEl('ak-stock-delta');
    const delta = Number((input.value || '').replace(/[^\d-]/g, ''));
    if (!delta) { akNotify('Isi jumlah perubahan stok'); return; }
    const item = AK.itemDetail;
    if (!item) return;
    const r = await AK.client.request('POST', '/api/items/' + encodeURIComponent(item.id) + '/stock', { delta, reason: 'penyesuaian manual' });
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal mengubah stok'); return; }
    AK.itemDetail = r.json.item;
    await akLoadItems();
    await akLoadStock();
    akNotify('Stok diperbarui: ' + r.json.item.stock);
    akOpenItem(item.id);
}

async function akDeleteItem(id) {
    if (!confirm('Hapus barang ini? Riwayat stok tetap tersimpan.')) return;
    const r = await AK.client.request('DELETE', '/api/items/' + encodeURIComponent(id));
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal menghapus'); return; }
    await akLoadItems();
    akGo('market');
    akNotify('Barang dihapus');
}

function akOpenBarcodeCard(barcode) {
    const item = AK.items.find(i => i.barcode === barcode);
    if (item) { akOpenItem(item.id); return; }
    if (akIsOperator()) {
        akOpenItemForm({ barcode });
        return;
    }
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">Barcode ' + akEsc(barcode) + '</h3>' +
        '<p class="text-xs text-zinc-500">Barang ini belum terdaftar di Toko. Operator akan mengisinya.</p>' +
        '<button onclick="akSheetClose()" class="mt-3 w-full py-3 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Tutup</button>');
}

/* --------------------------------------------------------------- chat */
async function akFetchMessages(roomId) {
    const r = await AK.client.request('GET', '/api/chat/rooms/' + encodeURIComponent(roomId) + '/messages?limit=80');
    if (r.status !== 200 || roomId !== AK.activeRoom) return false;
    AK.messages = r.json.messages || [];
    const members = r.json.members || [];
    const el = akEl('ak-chat-members');
    if (el) {
        el.innerHTML = members.map(m =>
            (AK.online[m.id] ? '<span class="text-emerald-600 font-bold">● ' : '<span class="text-zinc-400">○ ') + akEsc(m.name) + '</span>').join(' · ');
    }
    akRenderMessages();
    return true;
}

async function akOpenRoom(roomId) {
    AK.activeRoom = roomId;
    AK.messages = [];
    akRenderMessages();
    if (await akFetchMessages(roomId)) {
        const room = AK.rooms.find(x => x.id === roomId);
        if (room) room.unread = 0;
        akUpdateChatBadge();
        await AK.client.request('POST', '/api/chat/read', { roomId, upTo: Date.now() });
    }
}

async function akSendChat() {
    const input = akEl('ak-chat-input');
    const text = (input.value || '').trim();
    if (!text) return;
    input.value = '';
    await akKirimPesan({ body: text });
}

async function akSendBarcodeCard() {
    const barcode = prompt('Kirim kartu barcode — masukkan nomor barcode:');
    if (!barcode) return;
    await akKirimPesan({ barcode: barcode.trim(), body: null });
}

async function akKirimPesan(payload) {
    if (!AK.activeRoom) { akNotify('Pilih ruang chat dulu'); return; }
    if (AK.client.state !== 'online') {
        AK.client.queue('chat', { roomId: AK.activeRoom, body: payload.body || null, barcode: payload.barcode || null });
        akNotify('Pesan masuk antrean — dikirim saat tersambung');
        return;
    }
    const r = await AK.client.request('POST', '/api/chat/messages', {
        roomId: AK.activeRoom, body: payload.body, barcode: payload.barcode || null
    });
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal mengirim pesan'); return; }
    if (!AK.messages.some(m => m.id === r.json.message.id)) AK.messages.push(r.json.message);
    akRenderMessages();
    akLoadRooms();
}

async function akNewDm() {
    const others = AK.members.filter(m => !m.isMe);
    if (!others.length) { akNotify('Belum ada anggota lain'); return; }
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-2">Chat pribadi</h3>' +
        others.map(m => '<button onclick="akStartDm(\'' + akEsc(m.id) + '\')" class="w-full text-left px-3 py-2.5 rounded-xl border border-zinc-200 mb-2 text-xs font-bold text-zinc-800 tap-scale">' +
            akEsc(m.name) + ' · ' + akRoleLabel(m.role) + '</button>').join(''));
}

async function akStartDm(userId) {
    const r = await AK.client.request('POST', '/api/chat/dm', { userId });
    akSheetClose();
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal membuat chat'); return; }
    await akLoadRooms();
    akOpenRoom(r.json.room.id);
}

function akChatBarcode(barcode) {
    akGo('chat');
    akKirimPesan({ barcode, body: 'Cek barcode ini' });
}

function akMarkRead() {
    if (!AK.user || !AK.activeRoom) return;
    AK.client.request('POST', '/api/chat/read', { roomId: AK.activeRoom, upTo: Date.now() })
        .then(() => akLoadRooms())
        .catch(() => {});
}

/* ------------------------------------------------------------ anggota */
async function akLoadMembersPage() {
    await akLoadMembers();
    await akLoadInvites();
    await akLoadActivity();
    akRenderMembersList();
    akRenderTeam();
}

function akOpenAddMember() {
    if (!akIsOperator()) { akNotify('Hanya Operator/Owner yang bisa menambah akun'); return; }
    const roles = akIsOwner()
        ? '<option value="SCANNER">Scanner</option><option value="OPERATOR">Operator</option>'
        : '<option value="SCANNER">Scanner</option>';
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">Tambah Akun</h3>' +
        '<p class="text-xs text-zinc-500 mb-3">Password sementara diberikan ke anggota; mereka wajib menggantinya saat pertama masuk.</p>' +
        '<form onsubmit="akCreateMember(event)" class="space-y-2.5">' +
        '<input id="ak-m-name" placeholder="Nama lengkap" class="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm">' +
        '<input id="ak-m-username" placeholder="Username (huruf kecil, tanpa spasi)" autocapitalize="none" class="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm">' +
        '<input id="ak-m-password" placeholder="Password sementara (min. 8, huruf+angka)" class="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm">' +
        '<select id="ak-m-role" class="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm bg-white">' + roles + '</select>' +
        '<p id="ak-m-error" class="text-[11px] font-semibold text-rose-600 hidden"></p>' +
        '<div class="grid grid-cols-2 gap-2"><button type="button" onclick="akSheetClose()" class="py-3 rounded-xl border border-zinc-200 text-xs font-bold tap-scale">Batal</button>' +
        '<button type="submit" class="py-3 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Buat Akun</button></div></form>');
}

async function akCreateMember(event) {
    if (event) event.preventDefault();
    const payload = {
        name: (akEl('ak-m-name').value || '').trim(),
        username: (akEl('ak-m-username').value || '').trim().toLowerCase(),
        password: akEl('ak-m-password').value || '',
        role: akEl('ak-m-role').value
    };
    const err = akEl('ak-m-error');
    err.classList.add('hidden');
    const r = await AK.client.request('POST', '/api/members', payload);
    if (r.status !== 200) {
        err.textContent = (r.json && r.json.message) || 'Gagal membuat akun';
        err.classList.remove('hidden');
        return;
    }
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">Akun dibuat</h3>' +
        '<p class="text-xs text-zinc-500 mb-3">Berikan detail ini ke ' + akEsc(r.json.member.name) + ':</p>' +
        '<div class="rounded-2xl bg-zinc-900 text-white p-4 space-y-2">' +
        '<div><p class="text-[10px] uppercase font-bold text-zinc-400">Username</p><p class="font-extrabold font-mono">' + akEsc(r.json.member.username) + '</p></div>' +
        '<div><p class="text-[10px] uppercase font-bold text-zinc-400">Password sementara</p><p class="font-extrabold font-mono">' + akEsc(r.json.tempPassword) + '</p></div>' +
        '<div><p class="text-[10px] uppercase font-bold text-zinc-400">Role</p><p class="font-extrabold">' + akRoleLabel(r.json.member.role) + '</p></div>' +
        '</div>' +
        '<button onclick="akSheetClose()" class="mt-3 w-full py-3 rounded-xl bg-emerald-600 text-white text-xs font-bold tap-scale">Selesai</button>');
    await akLoadMembersPage();
}

function akMemberSheet(id) {
    const m = AK.members.find(x => x.id === id);
    if (!m) return;
    const roleOptions = akIsOwner()
        ? '<option value="SCANNER"' + (m.role === 'SCANNER' ? ' selected' : '') + '>Scanner</option>' +
          '<option value="OPERATOR"' + (m.role === 'OPERATOR' ? ' selected' : '') + '>Operator</option>'
        : '';
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">' + akEsc(m.name) + '</h3>' +
        '<p class="text-[11px] text-zinc-500 mb-3 font-mono">@' + akEsc(m.username) + ' · ' + akRoleLabel(m.role) + '</p>' +
        '<input id="ak-me-name" value="' + akEsc(m.name) + '" class="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm mb-2">' +
        (roleOptions ? '<select id="ak-me-role" class="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm mb-2 bg-white">' + roleOptions + '</select>' : '') +
        '<div class="grid grid-cols-2 gap-2 mt-2">' +
        '<button onclick="akSimpanMember(\'' + akEsc(id) + '\')" class="py-2.5 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Simpan</button>' +
        '<button onclick="akResetPassword(\'' + akEsc(id) + '\')" class="py-2.5 rounded-xl border border-zinc-200 text-xs font-bold tap-scale">Reset Password</button>' +
        '<button onclick="akToggleMember(\'' + akEsc(id) + '\',\'' + (m.status === 'active' ? 'disabled' : 'active') + '\')" class="py-2.5 rounded-xl border border-zinc-200 text-xs font-bold tap-scale">' +
        (m.status === 'active' ? 'Nonaktifkan' : 'Aktifkan') + '</button>' +
        '<button onclick="akDeleteMember(\'' + akEsc(id) + '\')" class="py-2.5 rounded-xl border border-rose-200 text-rose-600 text-xs font-bold tap-scale">Hapus</button>' +
        '</div>' +
        '<p class="text-[10px] text-zinc-400 mt-2">Menghapus akun menyembunyikannya tetapi seluruh riwayat aktivitas tetap tersimpan.</p>');
}

async function akSimpanMember(id) {
    const payload = {};
    const nameEl = akEl('ak-me-name');
    const roleEl = akEl('ak-me-role');
    if (nameEl && nameEl.value.trim()) payload.name = nameEl.value.trim();
    if (roleEl && roleEl.value) payload.role = roleEl.value;
    const r = await AK.client.request('PATCH', '/api/members/' + encodeURIComponent(id), payload);
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal menyimpan'); return; }
    akSheetClose();
    await akLoadMembersPage();
    akNotify('Anggota diperbarui');
}

async function akResetPassword(id) {
    if (!confirm('Buat password sementara baru? Semua sesi anggota ini akan dicabut.')) return;
    const r = await AK.client.request('POST', '/api/members/' + encodeURIComponent(id) + '/reset', {});
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal reset'); return; }
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">Password sementara</h3>' +
        '<div class="rounded-2xl bg-zinc-900 text-white p-4"><p class="text-[10px] uppercase font-bold text-zinc-400">Password baru</p>' +
        '<p class="text-xl font-extrabold font-mono">' + akEsc(r.json.tempPassword) + '</p></div>' +
        '<p class="text-[11px] text-zinc-500 mt-2">Anggota wajib menggantinya saat login berikutnya.</p>' +
        '<button onclick="akSheetClose()" class="mt-3 w-full py-3 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Tutup</button>');
}

async function akToggleMember(id, status) {
    const r = await AK.client.request('PATCH', '/api/members/' + encodeURIComponent(id), { status });
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal mengubah status'); return; }
    akSheetClose();
    await akLoadMembersPage();
    akNotify(status === 'active' ? 'Akun diaktifkan' : 'Akun dinonaktifkan');
}

async function akDeleteMember(id) {
    if (!confirm('Hapus akun ini? Riwayat aktivitas tetap dipertahankan.')) return;
    const r = await AK.client.request('DELETE', '/api/members/' + encodeURIComponent(id));
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal menghapus'); return; }
    akSheetClose();
    await akLoadMembersPage();
    akNotify('Akun dihapus');
}

/* ----------------------------------------------------------- keamanan */
async function akLoadDevices() {
    const box = akEl('ak-devices-list');
    if (!box) return;
    const r = await AK.client.request('GET', '/api/devices');
    const rows = (r.json && r.json.devices) || [];
    box.innerHTML = rows.length ? rows.map(d =>
        '<div class="flex items-center justify-between gap-2 rounded-xl border border-zinc-200 p-2.5">' +
        '<div class="min-w-0"><p class="text-xs font-bold text-zinc-900 truncate">' + akEsc(d.name) + (d.current ? ' (ini)' : '') + '</p>' +
        '<p class="text-[10px] text-zinc-500">' + akEsc(d.user || '') + ' · ' + akAgo(d.lastSeen) + (d.revoked ? ' · dicabut' : '') + '</p></div>' +
        (d.revoked ? '' : '<button onclick="akRevokeDevice(\'' + akEsc(d.id) + '\')" class="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 text-[10px] font-bold tap-scale shrink-0">Cabut</button>') +
        '</div>').join('') : '<p class="text-[11px] text-zinc-500">Belum ada perangkat.</p>';
}

async function akRevokeDevice(id) {
    if (!confirm('Cabut akses perangkat ini? HP tersebut harus login ulang.')) return;
    const r = await AK.client.request('POST', '/api/devices/' + encodeURIComponent(id) + '/revoke');
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal mencabut'); return; }
    await akLoadDevices();
    akNotify('Perangkat dicabut');
}

async function akLoadSessions() {
    const box = akEl('ak-sessions-list');
    if (!box) return;
    const r = await AK.client.request('GET', '/api/sessions');
    const rows = (r.json && r.json.sessions) || [];
    box.innerHTML = rows.length ? rows.map(s =>
        '<div class="flex items-center justify-between gap-2 rounded-xl border border-zinc-200 p-2.5">' +
        '<div class="min-w-0"><p class="text-xs font-bold text-zinc-900">' + akEsc(s.user || '') + (s.current ? ' (ini)' : '') + '</p>' +
        '<p class="text-[10px] text-zinc-500">masuk ' + akAgo(s.createdAt) + ' · aktif ' + akAgo(s.lastSeen) + '</p></div>' +
        (s.revoked || s.current ? '' : '<button onclick="akRevokeSession(\'' + akEsc(s.tokenHash) + '\')" class="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 text-[10px] font-bold tap-scale shrink-0">Cabut</button>') +
        '</div>').join('') : '<p class="text-[11px] text-zinc-500">Belum ada sesi.</p>';
}

async function akRevokeSession(hash) {
    const r = await AK.client.request('POST', '/api/sessions/' + encodeURIComponent(hash) + '/revoke');
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal mencabut sesi'); return; }
    await akLoadSessions();
    akNotify('Sesi dicabut');
}

async function akRotatePin() {
    if (!akIsOwner()) { akNotify('Hanya Owner yang bisa membuat PIN baru'); return; }
    if (!confirm('Buat PIN ruang baru? PIN lama langsung tidak berlaku untuk pairing.')) return;
    const r = await AK.client.request('POST', '/api/workspace/pin');
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal membuat PIN'); return; }
    akSimpanPinRuang(r.json.room, r.json.pin);
    akShow('ak-pin-box', true);
    if (akEl('ak-pin-value')) akEl('ak-pin-value').textContent = r.json.pin;
    akNotify('PIN baru dibuat — catat sekarang');
}

async function akBackup() {
    const r = await AK.client.request('GET', '/api/backup');
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal membuat cadangan'); return; }
    const text = JSON.stringify(r.json.backup, null, 2);
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">Cadangan Workspace</h3>' +
        '<p class="text-xs text-zinc-500 mb-2">Salin teks di bawah dan simpan di tempat aman (catatan/berkas). Ukuran ' + Math.round(text.length / 1024) + ' KB.</p>' +
        '<textarea id="ak-backup-text" readonly class="w-full h-40 rounded-xl border border-zinc-200 p-2 text-[10px] font-mono">' + akEsc(text) + '</textarea>' +
        '<div class="grid grid-cols-2 gap-2 mt-2">' +
        '<button onclick="akCopyBackup()" class="py-2.5 rounded-xl border border-zinc-200 text-xs font-bold tap-scale">Salin</button>' +
        '<button onclick="akSheetClose()" class="py-2.5 rounded-xl bg-zinc-900 text-white text-xs font-bold tap-scale">Tutup</button></div>');
}

function akCopyBackup() {
    const el = akEl('ak-backup-text');
    if (!el) return;
    el.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    if (!ok && navigator.clipboard) navigator.clipboard.writeText(el.value).catch(() => {});
    akNotify(ok ? 'Cadangan disalin' : 'Tekan lama teks lalu Salin');
}

function akRestorePrompt() {
    akSheetOpen('<h3 class="text-base font-extrabold text-zinc-900 mb-1">Pulihkan Cadangan</h3>' +
        '<p class="text-xs text-zinc-500 mb-2">Tempel teks cadangan JSON. Data workspace saat ini akan diganti.</p>' +
        '<textarea id="ak-restore-text" class="w-full h-40 rounded-xl border border-zinc-200 p-2 text-[10px] font-mono" placeholder="{ &quot;app&quot;: &quot;AmanahKu&quot; ... }"></textarea>' +
        '<div class="grid grid-cols-2 gap-2 mt-2">' +
        '<button onclick="akSheetClose()" class="py-2.5 rounded-xl border border-zinc-200 text-xs font-bold tap-scale">Batal</button>' +
        '<button onclick="akRestoreGo()" class="py-2.5 rounded-xl bg-rose-600 text-white text-xs font-bold tap-scale">Pulihkan</button></div>');
}

async function akRestoreGo() {
    const el = akEl('ak-restore-text');
    let parsed;
    try { parsed = JSON.parse(el.value); } catch (e) { akNotify('Teks cadangan bukan JSON yang sah'); return; }
    if (!confirm('Ganti seluruh data workspace dengan cadangan ini?')) return;
    const r = await AK.client.request('POST', '/api/restore', { backup: parsed });
    if (r.status !== 200) { akNotify((r.json && r.json.message) || 'Gagal memulihkan'); return; }
    akSheetClose();
    await akLoadData();
    akNotify('Cadangan dipulihkan (' + r.json.restored + ' baris)');
}

/* ---------------------------------------- kompatibilitas pengaturan lama */
function akSimpanSyncSetting() {
    const base = akEl('set-sync-base');
    if (base && base.value.trim()) AK.client.setBaseUrl(base.value.trim());
    if (AK.client.token) {
        AK.client.disconnect();
        AK.client.connect();
    } else {
        akBoot();
    }
    akNotify('Alamat server disimpan');
}

function akResetMarket() {
    if (!confirm('Hapus sesi & antrean lokal di HP ini? Data di server tidak terhapus.')) return;
    AK.client.pending = [];
    try { localStorage.removeItem('amanahku.team.queue.v1'); } catch (e) {}
    AK.client.clearSession();
    AK.user = null;
    AK.workspace = null;
    akRenderAll();
    akGo('login');
}

/** Impor produk dari versi lama (store.market.products) ke server. */
async function akImporProdukLama() {
    if (!akIsOperator()) { akNotify('Masuk sebagai Operator dulu'); return; }
    let products = [];
    try {
        const raw = localStorage.getItem('syarif_workspace_v2');
        const parsed = raw ? JSON.parse(raw) : null;
        products = (parsed && parsed.market && Array.isArray(parsed.market.products)) ? parsed.market.products : [];
    } catch (e) { products = []; }
    if (!products.length) { akNotify('Tidak ada produk lama di HP ini'); return; }
    let masuk = 0, lewat = 0;
    for (const p of products) {
        const kode = String(p.kode || '').trim();
        if (!kode) continue;
        const r = await AK.client.request('POST', '/api/items', {
            barcode: kode, name: p.nama || ('Produk ' + kode), category: '', stock: 0,
            buyPrice: 0, sellPrice: Number(p.harga || 0)
        });
        if (r.status === 200) masuk++; else lewat++;
    }
    await akLoadItems();
    akRenderAll();
    akNotify('Impor selesai: ' + masuk + ' produk masuk, ' + lewat + ' dilewati');
}

/* --------------------------------------------------- pemindaian berkala */
function akPoll() {
    if (!AK.user) { akBoot(); return; }
    if (AK.client.state !== 'online') AK.client.connect();
    AK.client.flushQueue();
    akLoadData();
}
