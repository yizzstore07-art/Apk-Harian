/* ==========================================================================
   FITUR: 3 USER (Devan, Syandi, Syarif Operator) · SCAN PRODUK · KIRIM KODE
   · TERIMA OPERATOR · CHAT
   File ini disisipkan apa adanya ke dalam <script> utama index.html oleh
   scripts/prepare-web.js (disisipkan pada penanda MARKET di index.html).

   Prinsip:
   - Tetap jalan 100% offline. Semua data disimpan di localStorage.
   - Chat & kirim kode memakai "kode ruang" lewat server publik (ntfy.sh) HANYA
     bila internet tersedia. Kalau tidak ada internet, kode tiket tetap
     ditampilkan dan bisa diketik manual oleh Operator -> fitur inti tidak pernah
     bergantung pada jaringan.
   ========================================================================== */

/* ---------------------------------------------------------------- konfigurasi */
const AK_USERS = [
    { id: 'devan', nama: 'Devan', peran: 'petugas', avatar: 'bg-blue-700', inisial: 'DV' },
    { id: 'syandi', nama: 'Syandi', peran: 'petugas', avatar: 'bg-emerald-700', inisial: 'SY' },
    { id: 'syarif', nama: 'Syarif', peran: 'operator', avatar: 'bg-zinc-900', inisial: 'SR' }
];

const AK_ROLE_LABEL = { petugas: 'Petugas', operator: 'Operator' };

/* Server sinkron (gratis, tanpa akun, tanpa kunci API).
   Bisa diganti lewat Pengaturan -> "Server Chat" bila ingin server lain. */
const AK_SYNC = {
    base: 'https://ntfy.sh',
    room: 'amanahku-3sahabat-9x7k',
    pollMs: 6000,
    lastPoll: 0,
    timer: null,
    online: false,
    busy: false,
    error: ''
};

/* ------------------------------------------------------------------ data awal */
function marketDefaults() {
    return {
        user: null,                       // id user yang sedang login
        users: {
            devan: { bio: 'Bagian gudang & stok barang.', color: 'bg-blue-700' },
            syandi: { bio: 'Bagian kasir & pelayanan pembeli.', color: 'bg-emerald-700' },
            syarif: { bio: 'Operator penerima kode produk.', color: 'bg-zinc-900' }
        },
        products: [                       // master produk (diisi dari scan / manual)
            { kode: '8991002101234', nama: 'Beras Premium 5kg', harga: 68000 },
            { kode: '8992761111234', nama: 'Minyak Goreng 2L', harga: 34000 },
            { kode: '8993175100019', nama: 'Gula Pasir 1kg', harga: 16000 }
        ],
        orders: [],                       // kiriman kode ke operator
        chats: [],                        // chat yang kita kirim
        inbox: [],                        // chat yang kita terima
        seen: {},                         // id event yang sudah diproses (anti dobel)
        readAt: { devan: 0, syandi: 0, syarif: 0 },
        attempts: [],                     // antrean kirim ulang saat offline
        log: []                           // riwayat singkat aktivitas
    };
}

/* ------------------------------------------------------------------ utilitas */
function akUser() {
    return AK_USERS.find(u => u.id === (store.market && store.market.user)) || null;
}

function akIsOperator() {
    const u = akUser();
    return !!u && u.peran === 'operator';
}

function akNama(id) {
    const u = AK_USERS.find(x => x.id === id);
    return u ? u.nama : (id || 'Sistem');
}

function akNow() {
    return Date.now();
}

function akTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function akDateTime(ts) {
    const d = new Date(ts);
    const tgl = d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
    return `${tgl} · ${akTime(ts)}`;
}

function akRandom(n) {
    // huruf saja: kode tiket = 2 huruf + 4 angka, mudah dibaca & diketik ulang
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let out = '';
    for (let i = 0; i < n; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
    return out;
}

function akEventId() {
    return 'e' + Date.now().toString(36) + akRandom(5).toLowerCase();
}

/* Kode tiket: 2 huruf + 4 angka, mudah dibaca/diketik ulang saat offline. */
function akTicketCode() {
    let code = '';
    while (!code || store.market.orders.some(o => o.tiket === code)) {
        code = akRandom(2) + String(Math.floor(1000 + Math.random() * 9000));
    }
    return code;
}

function akEscape(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ------------------------------------------------------- login / pilih user */
function akRequireLogin() {
    if (akUser()) return true;
    akOpenLogin();
    return false;
}

function akOpenLogin() {
    const el = document.getElementById('view-market');
    if (el) switchTab('market');
    akRenderLogin();
}

function akPickUser(id) {
    const u = AK_USERS.find(x => x.id === id);
    if (!u) return;
    store.market.user = id;
    store.profile.name = u.nama;
    store.profile.color = store.market.users[id]?.color || u.avatar;
    saveStore();
    akRenderAll();
    notify(`Masuk sebagai ${u.nama} (${AK_ROLE_LABEL[u.peran]})`);
    // Setelah login, langsung tawarkan scan untuk petugas / terima kode untuk operator.
    if (u.peran === 'operator') akRenderOrders();
}

function akLogout() {
    if (!confirm('Keluar dari akun ini? Data tetap tersimpan di HP.')) return;
    store.market.user = null;
    saveStore();
    akRenderAll();
    notify('Berhasil keluar akun');
}

function akRenderLogin() {
    const box = document.getElementById('ak-login-list');
    if (!box) return;
    box.innerHTML = AK_USERS.map(u => `
        <button type="button" onclick="akPickUser('${u.id}')" class="w-full flex items-center gap-3 p-3.5 rounded-2xl border border-zinc-200 bg-white hover:bg-zinc-50 transition tap-scale text-left">
            <span class="w-10 h-10 rounded-full ${u.avatar} text-white flex items-center justify-center text-xs font-extrabold shrink-0">${u.inisial}</span>
            <span class="min-w-0 flex-1">
                <span class="block text-sm font-bold text-zinc-900 truncate">${u.nama}</span>
                <span class="block text-[11px] text-zinc-500">${AK_ROLE_LABEL[u.peran]}${u.peran === 'operator' ? ' · menerima kode' : ' · scan & kirim kode'}</span>
            </span>
            <svg class="w-4 h-4 text-zinc-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
        </button>`).join('');
}

/* ------------------------------------------------------------ master produk */
function akCariProduk(kode) {
    const key = String(kode || '').trim();
    if (!key) return null;
    return store.market.products.find(p => p.kode === key)
        || store.market.products.find(p => p.kode.toLowerCase() === key.toLowerCase())
        || null;
}

function akSimpanProduk(kode, nama, harga) {
    const key = String(kode || '').trim();
    if (!key) return;
    const ada = akCariProduk(key);
    const h = Number(harga) || 0;
    if (ada) {
        ada.nama = String(nama || ada.nama).trim() || ada.nama;
        ada.harga = h || ada.harga;
        return;
    }
    store.market.products.push({ kode: key, nama: String(nama || 'Produk ' + key).trim(), harga: h });
}

/* Menjelaskan format kode yang diketik/discan agar pengguna paham. */
function akJenisKode(kode) {
    const k = String(kode || '').trim();
    if (!k) return '';
    if (/^\d{13}$/.test(k)) return 'Format: EAN-13 (barcode produk)';
    if (/^\d{12}$/.test(k)) return 'Format: UPC-A (barcode produk)';
    if (/^\d{8}$/.test(k)) return 'Format: EAN-8';
    if (/^\d+$/.test(k)) return 'Format: angka (' + k.length + ' digit)';
    return 'Format: teks / Code-128 / Code-39';
}

function akIsiProdukDariKode() {
    const kode = document.getElementById('scan-kode').value.trim();
    const kodeInfo = document.getElementById('scan-kode-info');
    if (kodeInfo) kodeInfo.textContent = akJenisKode(kode);
    const p = akCariProduk(kode);
    const info = document.getElementById('scan-produk-info');
    if (p) {
        document.getElementById('scan-nama').value = p.nama;
        document.getElementById('scan-harga').value = p.harga || '';
        if (info) {
            info.textContent = `Produk dikenal: ${p.nama}${p.harga ? ' · Rp ' + Number(p.harga).toLocaleString('id-ID') : ''}`;
            info.className = 'text-[11px] font-semibold text-emerald-600 mt-1';
        }
    } else if (info) {
        info.textContent = kode ? 'Produk baru — isi nama & harga di bawah, otomatis tersimpan.' : '';
        info.className = 'text-[11px] font-semibold text-zinc-500 mt-1';
    }
}

/* --------------------------------------------------------------- alur scan */
function akOpenScan() {
    if (!akRequireLogin()) return;
    document.getElementById('scan-step-1').classList.remove('hidden');
    document.getElementById('scan-step-2').classList.add('hidden');
    document.getElementById('scan-hasil').classList.add('hidden');
    document.getElementById('scan-kode').value = '';
    document.getElementById('scan-nama').value = '';
    document.getElementById('scan-harga').value = '';
    document.getElementById('scan-qty').value = '1';
    document.getElementById('scan-catatan').value = '';
    document.getElementById('scan-produk-info').textContent = '';
    document.getElementById('sheet-scan').classList.remove('hidden');
    akRenderScanQuickList();
}

function akCloseScan() {
    akStopCamera();
    document.getElementById('sheet-scan').classList.add('hidden');
}

function akRenderScanQuickList() {
    const box = document.getElementById('scan-quick-list');
    if (!box) return;
    const items = store.market.products.slice(-12).reverse();
    box.innerHTML = items.length
        ? items.map(p => `
            <button type="button" onclick="akPilihProduk('${akEscape(p.kode)}')" class="px-3 py-1.5 rounded-full border border-zinc-200 bg-white text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 tap-scale whitespace-nowrap">
                ${akEscape(p.nama)}
            </button>`).join('')
        : '<p class="text-[11px] text-zinc-500">Belum ada produk tersimpan. Scan atau ketik kode baru.</p>';
}

function akPilihProduk(kode) {
    document.getElementById('scan-kode').value = kode;
    akIsiProdukDariKode();
}

function akScanLanjut() {
    const kode = document.getElementById('scan-kode').value.trim();
    if (!kode) {
        notify('Kode produk masih kosong');
        return;
    }
    akIsiProdukDariKode();
    akStopCamera();
    document.getElementById('scan-step-1').classList.add('hidden');
    document.getElementById('scan-step-2').classList.remove('hidden');
}

function akScanKembali() {
    document.getElementById('scan-step-2').classList.add('hidden');
    document.getElementById('scan-step-1').classList.remove('hidden');
}

/* --------------------------------------------------------- kirim kode (order) */
function akKirimKode() {
    if (!akRequireLogin()) return;
    const u = akUser();
    const kode = document.getElementById('scan-kode').value.trim();
    const nama = document.getElementById('scan-nama').value.trim() || 'Produk ' + kode;
    const harga = Number(document.getElementById('scan-harga').value) || 0;
    const qty = Math.max(1, Number(document.getElementById('scan-qty').value) || 1);
    const catatan = document.getElementById('scan-catatan').value.trim();
    if (!kode) {
        notify('Kode produk kosong');
        return;
    }
    akSimpanProduk(kode, nama, harga);

    const order = {
        tiket: akTicketCode(),
        dari: u.id,
        ke: 'syarif',
        kode,
        produk: nama,
        harga,
        qty,
        catatan,
        status: 'menunggu',
        dikirimAt: akNow(),
        diterimaAt: 0,
        oleh: ''
    };
    store.market.orders.push(order);
    store.market.log.unshift({ t: akNow(), teks: `${u.nama} mengirim kode ${order.tiket} (${nama})` });
    akPushEvent('order', order);

    /* Simpan juga ke transaksi/tabungan besar? Tidak — cukup stok produk saat diterima. */
    saveStore();

    const hasil = document.getElementById('scan-hasil');
    hasil.classList.remove('hidden');
    document.getElementById('scan-hasil-kode').textContent = order.tiket;
    document.getElementById('scan-hasil-info').textContent =
        `Kode tiket untuk ${nama} (${qty}x) sudah dikirim ke Syarif Operator. ` +
        `Bila HP operator sedang tanpa internet, sampaikan kode ini langsung: ${order.tiket}`;
    document.getElementById('scan-step-2').classList.add('hidden');
    akRenderScanQuickList();
    akRenderOrders();
    notify(`Kode ${order.tiket} terkirim ke Operator`);
}

function akCopyTiket(code) {
    const text = String(code || '');
    try {
        if (window.Android && window.Android.copyText) {
            window.Android.copyText(text);
            notify('Kode tiket disalin');
            return;
        }
    } catch (e) {}
    try {
        navigator.clipboard.writeText(text);
        notify('Kode tiket disalin');
    } catch (e) {
        notify('Kode tiket: ' + text);
    }
}

/* ------------------------------------------------------- terima operator */
function akPendingOrders() {
    return store.market.orders
        .filter(o => o.status === 'menunggu' && (!akIsOperator() || o.ke === 'syarif'))
        .sort((a, b) => b.dikirimAt - a.dikirimAt);
}

function akMyOrders() {
    const u = akUser();
    if (!u) return [];
    return store.market.orders.filter(o => o.dari === u.id).sort((a, b) => b.dikirimAt - a.dikirimAt);
}

function akRenderOrders() {
    const panel = document.getElementById('operator-panel');
    if (panel) panel.classList.toggle('hidden', !akIsOperator());
    const badge = document.getElementById('ak-operator-badge');
    if (badge) {
        const n = store.market.orders.filter(o => o.status === 'menunggu').length;
        badge.textContent = String(n);
        badge.classList.toggle('hidden', n === 0);
    }

    const box = document.getElementById('operator-order-list');
    if (box) {
        const list = akPendingOrders();
        box.innerHTML = list.length ? list.map(o => `
            <div class="p-3.5 rounded-2xl border border-zinc-200 bg-white space-y-2">
                <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0">
                        <p class="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Kode tiket</p>
                        <p class="text-lg font-extrabold tracking-widest text-zinc-900">${akEscape(o.tiket)}</p>
                    </div>
                    <span class="text-[10px] font-bold bg-amber-100 text-amber-700 px-2 py-1 rounded-md shrink-0">Menunggu</span>
                </div>
                <p class="text-xs text-zinc-700 font-semibold">${akEscape(o.produk)} · ${o.qty}x</p>
                <p class="text-[11px] text-zinc-500">Kode: ${akEscape(o.kode)} · dari ${akEscape(akNama(o.dari))} · ${akDateTime(o.dikirimAt)}</p>
                ${o.catatan ? `<p class="text-[11px] text-zinc-500 italic">"${akEscape(o.catatan)}"</p>` : ''}
                <div class="grid grid-cols-2 gap-2 pt-0.5">
                    <button onclick="akTerimaKode('${akEscape(o.tiket)}')" class="py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold tap-scale">Terima</button>
                    <button onclick="akTolakKode('${akEscape(o.tiket)}')" class="py-2.5 rounded-xl border border-rose-200 text-rose-600 text-xs font-bold tap-scale">Tolak</button>
                </div>
            </div>`).join('')
            : '<p class="text-[11px] text-zinc-500">Belum ada kiriman menunggu. Kode dari Devan/Syandi akan muncul di sini.</p>';
    }

    const mine = document.getElementById('my-order-list');
    if (mine) {
        const list = akMyOrders().slice(0, 12);
        mine.innerHTML = list.length ? list.map(o => {
            const warna = o.status === 'menunggu' ? 'bg-amber-100 text-amber-700'
                : o.status === 'diterima' ? 'bg-emerald-100 text-emerald-700'
                : 'bg-rose-100 text-rose-700';
            const label = o.status === 'menunggu' ? 'Menunggu' : o.status === 'diterima' ? 'Diterima' : 'Ditolak';
            return `
            <div class="p-3 rounded-xl border border-zinc-200 bg-white flex items-center justify-between gap-3">
                <div class="min-w-0">
                    <p class="text-xs font-bold text-zinc-900 truncate">${akEscape(o.produk)} · ${o.qty}x</p>
                    <p class="text-[11px] text-zinc-500">${akEscape(o.tiket)} · ${akDateTime(o.dikirimAt)}</p>
                </div>
                <span class="text-[10px] font-bold px-2 py-1 rounded-md shrink-0 ${warna}">${label}</span>
            </div>`;
        }).join('') : '<p class="text-[11px] text-zinc-500">Belum ada kode yang kamu kirim.</p>';
    }
}

/* Pintasan: buka panel terima kode (atau arahkan ke scan bila bukan operator). */
function akBukaTerimaKode() {
    const u = akUser();
    if (!u) {
        akOpenLogin();
        return;
    }
    if (!akIsOperator()) {
        notify('Kamu ' + AK_ROLE_LABEL[u.peran] + ' — pilih scan produk untuk mengirim kode');
        akOpenScan();
        return;
    }
    akRenderOrders();
    const panel = document.getElementById('operator-panel');
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    akRenderAll();
    notify('Panel terima kode dibuka');
}

function akCariTiket(tiket) {
    const key = String(tiket || '').trim().toUpperCase();
    if (!key) return null;
    return store.market.orders.find(o => o.tiket.toUpperCase() === key) || null;
}

/* Operator menerima kode yang diketik manual (saat offline / beda jaringan). */
function akTerimaManual() {
    if (!akRequireLogin()) return;
    if (!akIsOperator()) {
        notify('Hanya Syarif Operator yang bisa menerima kode');
        return;
    }
    const input = document.getElementById('operator-manual-input');
    const tiket = input ? input.value.trim() : '';
    const order = akCariTiket(tiket);
    if (!order) {
        notify('Kode tiket tidak ditemukan: ' + (tiket || '-'));
        return;
    }
    akTerimaKode(order.tiket);
    if (input) input.value = '';
}

function akTerimaKode(tiket) {
    if (!akIsOperator()) {
        notify('Hanya Syarif Operator yang bisa menerima kode');
        return;
    }
    const order = akCariTiket(tiket);
    if (!order) {
        notify('Kode tiket tidak ditemukan');
        return;
    }
    if (order.status !== 'menunggu') {
        notify(`Kode ${order.tiket} sudah ${order.status}`);
        return;
    }
    const u = akUser();
    order.status = 'diterima';
    order.diterimaAt = akNow();
    order.oleh = u ? u.nama : 'Operator';
    /* Stok produk bertambah & tercatat sebagai pemasok masuk bila harga diisi. */
    akSimpanProduk(order.kode, order.produk, order.harga);
    store.market.log.unshift({ t: akNow(), teks: `${order.oleh} menerima kode ${order.tiket} (${order.produk})` });
    akPushEvent('order-status', { tiket: order.tiket, status: 'diterima', oleh: order.oleh });
    saveStore();
    akRenderOrders();
    notify(`Kode ${order.tiket} diterima`);
}

function akTolakKode(tiket) {
    if (!akIsOperator()) {
        notify('Hanya Syarif Operator yang bisa menolak kode');
        return;
    }
    const order = akCariTiket(tiket);
    if (!order || order.status !== 'menunggu') return;
    if (!confirm(`Tolak kode ${order.tiket}?`)) return;
    const u = akUser();
    order.status = 'ditolak';
    order.diterimaAt = akNow();
    order.oleh = u ? u.nama : 'Operator';
    akPushEvent('order-status', { tiket: order.tiket, status: 'ditolak', oleh: order.oleh });
    saveStore();
    akRenderOrders();
    notify(`Kode ${order.tiket} ditolak`);
}

/* ------------------------------------------------------------------- chat */
function akContacts() {
    const me = akUser();
    return AK_USERS.filter(u => !me || u.id !== me.id);
}

function akActiveChat() {
    const me = akUser();
    const contacts = akContacts();
    const saved = store.market.chatWith;
    if (saved && contacts.some(u => u.id === saved)) return saved;
    const el = document.getElementById('chat-target');
    const fromSelect = el ? el.value : '';
    if (fromSelect && contacts.some(u => u.id === fromSelect)) return fromSelect;
    // Operator otomatis membuka chat ke petugas pertama; petugas ke Operator.
    if (me && me.peran === 'petugas') return 'syarif';
    return contacts.length ? contacts[0].id : 'syarif';
}

function akPilihChat(id) {
    if (!AK_USERS.some(u => u.id === id)) return;
    store.market.chatWith = id;
    saveStore();
    akRenderChat();
    akMarkRead();
}

function akChatThread(peer) {
    const me = akUser();
    if (!me) return [];
    const mine = store.market.chats.filter(c => c.dari === me.id && c.ke === peer);
    const theirs = store.market.inbox.filter(c => c.dari === peer && (c.ke === me.id || !c.ke));
    return mine.concat(theirs).sort((a, b) => a.at - b.at);
}

function akRenderChat() {
    const box = document.getElementById('chat-messages');
    if (!box) return;
    const me = akUser();
    if (!me) {
        box.innerHTML = '<p class="text-xs text-zinc-500 text-center py-6">Masuk sebagai salah satu user untuk mulai chat.</p>';
        return;
    }
    const peer = akActiveChat();
    const thread = akChatThread(peer);
    box.innerHTML = thread.length ? thread.map(m => {
        const own = m.dari === me.id;
        return `
        <div class="flex ${own ? 'justify-end' : 'justify-start'}">
            <div class="max-w-[78%] ${own ? 'bg-zinc-900 text-white rounded-2xl rounded-br-md' : 'bg-white border border-zinc-200 text-zinc-900 rounded-2xl rounded-bl-md'} px-3.5 py-2.5">
                ${own ? '' : `<p class="text-[10px] font-bold text-zinc-500 mb-0.5">${akEscape(akNama(m.dari))}</p>`}
                <p class="text-xs leading-relaxed whitespace-pre-wrap break-words">${akEscape(m.teks)}</p>
                <p class="text-[9px] mt-1 ${own ? 'text-zinc-400' : 'text-zinc-400'} text-right">
                    ${akTime(m.at)}${own && m.terkirim === false ? ' · menunggu sinyal' : ''}
                </p>
            </div>
        </div>`;
    }).join('') : `<p class="text-xs text-zinc-500 text-center py-8">Belum ada pesan dengan ${akNama(peer)}.<br>Coba sapa dulu 👋</p>`;

    const head = document.getElementById('chat-peer-name');
    if (head) head.textContent = akNama(peer);
    box.scrollTop = box.scrollHeight;

    const chips = document.getElementById('chat-contacts');
    if (chips) {
        chips.innerHTML = akContacts().map(u => {
            const aktif = u.id === peer;
            return `<button type="button" onclick="akPilihChat('${u.id}')" class="flex items-center gap-2 px-3 py-1.5 rounded-full border ${aktif ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-700'} text-[11px] font-bold tap-scale">
                <span class="w-4 h-4 rounded-full ${u.avatar} text-white text-[8px] font-extrabold flex items-center justify-center">${u.inisial}</span>
                ${u.nama}
            </button>`;
        }).join('');
    }
}

function akKirimChat() {
    if (!akRequireLogin()) return;
    const me = akUser();
    const input = document.getElementById('chat-input');
    const teks = input ? input.value.trim() : '';
    if (!teks) return;
    const peer = akActiveChat();
    const msg = { id: akEventId(), dari: me.id, ke: peer, teks, at: akNow(), terkirim: false };
    store.market.chats.push(msg);
    if (input) input.value = '';
    akPushEvent('chat', msg);
    saveStore();
    akRenderChat();
}

/* Menandai pesan kita sudah sampai server (status centang). */
function akTandaiTerkirim(id) {
    const m = store.market.chats.find(c => c.id === id);
    if (m && !m.terkirim) {
        m.terkirim = true;
        saveStore();
        akRenderChat();
    }
}

/* --------------------------------------------------- sinkron (kode ruang) */
function akSyncUrl(suffix) {
    const base = (store.market.syncBase || AK_SYNC.base).replace(/\/+$/, '');
    const room = (store.market.room || AK_SYNC.room).trim() || AK_SYNC.room;
    return `${base}/${encodeURIComponent(room)}${suffix || ''}`;
}

function akTransport() {
    return window.__akTransport || window.fetch;
}

/* Kirim satu kejadian ke server ruang. Bila gagal, masuk antrean & dikirim ulang. */
async function akPushEvent(type, payload) {
    const me = akUser();
    const ev = {
        id: payload && payload.id ? payload.id : akEventId(),
        type,
        dari: me ? me.id : 'system',
        at: akNow(),
        payload
    };
    if (ev.type === 'chat') ev.id = payload.id;
    store.market.seen[ev.id] = 1;
    try {
        const doFetch = akTransport();
        const res = await doFetch(akSyncUrl(''), {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: JSON.stringify(ev)
        });
        if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : '-'));
        AK_SYNC.online = true;
        AK_SYNC.error = '';
        if (ev.type === 'chat') akTandaiTerkirim(ev.id);
    } catch (e) {
        AK_SYNC.online = false;
        AK_SYNC.error = String(e && e.message || e);
        store.market.attempts.push(ev);
        saveStore();
    }
    akRenderSyncStatus();
    return ev;
}

function akApplyEvent(ev) {
    if (!ev || !ev.id || store.market.seen[ev.id]) return false;
    const me = akUser();
    if (!me) return false;
    store.market.seen[ev.id] = 1;
    const p = ev.payload || {};

    if (ev.type === 'chat') {
        if (ev.dari === me.id) return false;
        if (p.ke && p.ke !== me.id) return false;
        if (store.market.inbox.some(c => c.id === p.id)) return false;
        store.market.inbox.push({ id: p.id, dari: ev.dari, ke: p.ke, teks: p.teks, at: p.at || ev.at });
        // Pesan baru langsung dibuka percakapannya supaya tidak terlewat.
        if (AK_USERS.some(u => u.id === ev.dari)) store.market.chatWith = ev.dari;
        return true;
    }
    if (ev.type === 'order') {
        if (ev.dari === me.id) return false;          // kiriman sendiri sudah ada
        if (!akIsOperator()) return false;            // hanya operator yang menerima kode
        if (store.market.orders.some(o => o.tiket === p.tiket)) return false;
        store.market.orders.push({
            tiket: p.tiket, dari: p.dari, ke: p.ke || 'syarif', kode: p.kode,
            produk: p.produk, harga: p.harga || 0, qty: p.qty || 1, catatan: p.catatan || '',
            status: 'menunggu', dikirimAt: p.dikirimAt || ev.at, diterimaAt: 0, oleh: ''
        });
        return true;
    }
    if (ev.type === 'order-status') {
        const o = akCariTiket(p.tiket);
        if (!o || o.dari !== me.id) return false;      // hanya pengirim yang perlu tahu
        o.status = p.status;
        o.diterimaAt = ev.at;
        o.oleh = p.oleh || 'Operator';
        return true;
    }
    return false;
}

/* Ambil kejadian baru dari server ruang (poll). */
async function akPoll() {
    if (AK_SYNC.busy) return;
    AK_SYNC.busy = true;
    try {
        const since = Math.floor((store.market.lastPollAt || (akNow() - 60 * 60 * 1000)) / 1000);
        const res = await akTransport()(akSyncUrl(`/json?poll=1&since=${since}`), { method: 'GET' });
        if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : '-'));
        const text = await res.text();
        let changed = false;
        String(text || '').split('\n').forEach(line => {
            if (!line.trim()) return;
            let row;
            try { row = JSON.parse(line); } catch (e) { return; }
            if (row.event === 'keepalive' || !row.message) return;
            let ev;
            try { ev = JSON.parse(row.message); } catch (e) { return; }
            if (akApplyEvent(ev)) changed = true;
        });
        AK_SYNC.online = true;
        AK_SYNC.error = '';
        store.market.lastPollAt = akNow();
        /* Kirim ulang antrean yang tertunda. */
        const queue = store.market.attempts.splice(0, store.market.attempts.length);
        if (changed || queue.length) saveStore();
        for (const ev of queue) {
            await akPushEvent(ev.type, ev.payload);
        }
        if (changed) {
            akRenderAll();
            akNotifyIncoming();
        }
    } catch (e) {
        AK_SYNC.online = false;
        AK_SYNC.error = String(e && e.message || e);
    } finally {
        AK_SYNC.busy = false;
        akRenderSyncStatus();
    }
}

function akStartSync() {
    if (AK_SYNC.timer) return;
    akPoll();
    AK_SYNC.timer = setInterval(akPoll, AK_SYNC.pollMs);
}

function akStopSync() {
    if (AK_SYNC.timer) {
        clearInterval(AK_SYNC.timer);
        AK_SYNC.timer = null;
    }
}

function akRenderSyncStatus() {
    const el = document.getElementById('sync-status');
    if (!el) return;
    const online = AK_SYNC.online;
    el.innerHTML = `<span class="inline-flex items-center gap-1.5 ${online ? 'text-emerald-600' : 'text-amber-600'} font-semibold">
        <span class="w-1.5 h-1.5 rounded-full ${online ? 'bg-emerald-500' : 'bg-amber-500'}"></span>
        ${online ? 'Tersambung · kode ruang aktif' : 'Offline · kirim kode manual tetap bisa'}
    </span>${AK_SYNC.error ? `<span class="text-[10px] text-zinc-400 ml-1">(${akEscape(AK_SYNC.error)})</span>` : ''}`;

    const pending = document.getElementById('sync-pending');
    if (pending) {
        const n = store.market.attempts.length;
        pending.textContent = n ? `${n} pesan menunggu sinyal` : '';
        pending.classList.toggle('hidden', n === 0);
    }
}

/* Notifikasi sederhana saat ada pesan / kode baru masuk. */
function akNotifyIncoming() {
    const me = akUser();
    if (!me) return;
    const unread = store.market.inbox.filter(c => c.at > (store.market.readAt[me.id] || 0)).length;
    const menunggu = akIsOperator()
        ? store.market.orders.filter(o => o.status === 'menunggu').length
        : store.market.orders.filter(o => o.dari === me.id && o.status !== 'menunggu').length;
    const badge = document.getElementById('ak-chat-badge');
    if (badge) {
        badge.textContent = String(unread);
        badge.classList.toggle('hidden', unread === 0);
    }
    if (unread > 0) {
        sendSystemNotification('Chat AmanahKu', `${unread} pesan baru masuk`, 2001);
    }
    if (menunggu > 0 && akIsOperator()) {
        sendSystemNotification('Kode Produk Baru', `${menunggu} kode menunggu diterima`, 2002);
    }
}

function akMarkRead() {
    const me = akUser();
    if (!me) return;
    store.market.readAt[me.id] = akNow();
    const badge = document.getElementById('ak-chat-badge');
    if (badge) badge.classList.add('hidden');
    saveStore();
}


/* ------------------------------------------------- daftar produk & aktivitas */
function akRenderProducts() {
    const box = document.getElementById('ak-product-list');
    const count = document.getElementById('ak-product-count');
    const list = store.market.products.slice().reverse();
    if (count) count.textContent = list.length + ' produk';
    if (!box) return;
    box.innerHTML = list.length ? list.map(p => `
        <button type="button" onclick="akPilihProduk('${akEscape(p.kode)}');akOpenScan();" class="px-3 py-1.5 rounded-full border border-zinc-200 bg-white text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 tap-scale">
            ${akEscape(p.nama)}${p.harga ? ' · ' + Number(p.harga).toLocaleString('id-ID') : ''}
        </button>`).join('')
        : '<p class="text-[11px] text-zinc-500">Belum ada produk. Scan produk pertama untuk memulai.</p>';
}

function akRenderLog() {
    const box = document.getElementById('ak-log-list');
    if (!box) return;
    const list = store.market.log.slice(0, 8);
    box.innerHTML = list.length ? list.map(l => `
        <div class="flex items-start gap-2">
            <span class="w-1.5 h-1.5 rounded-full bg-zinc-300 mt-1.5 shrink-0"></span>
            <p class="text-[11px] text-zinc-600 leading-relaxed">${akEscape(l.teks)}<span class="text-zinc-400"> · ${akDateTime(l.t)}</span></p>
        </div>`).join('')
        : '<p class="text-[11px] text-zinc-500">Belum ada aktivitas.</p>';
}

/* Badge di navigasi bawah (Toko & Chat) */
function akRenderNavBadges() {
    const me = akUser();
    const unread = me ? store.market.inbox.filter(c => c.at > (store.market.readAt[me.id] || 0)).length : 0;
    const menunggu = me
        ? (akIsOperator()
            ? store.market.orders.filter(o => o.status === 'menunggu').length
            : store.market.orders.filter(o => o.dari === me.id && o.status !== 'menunggu' && !o.dibaca).length)
        : 0;
    const chatBadge = document.getElementById('nav-chat-badge');
    if (chatBadge) {
        chatBadge.textContent = String(unread);
        chatBadge.classList.toggle('hidden', unread === 0);
    }
    const tokoBadge = document.getElementById('nav-market-badge');
    if (tokoBadge) {
        tokoBadge.textContent = String(menunggu);
        tokoBadge.classList.toggle('hidden', menunggu === 0);
    }
}

/* --------------------------------------------------------------- render all */
function akRenderAll() {
    const u = akUser();
    const loginCard = document.getElementById('ak-login-card');
    const mainCard = document.getElementById('ak-main-card');
    if (loginCard) loginCard.classList.toggle('hidden', !!u);
    if (mainCard) mainCard.classList.toggle('hidden', !u);
    akRenderLogin();

    const akun = document.getElementById('ak-active-user');
    if (akun) {
        akun.innerHTML = u
            ? `<span class="w-8 h-8 rounded-full ${u.avatar} text-white text-[10px] font-extrabold flex items-center justify-center shrink-0">${u.inisial}</span>
               <span class="min-w-0"><span class="block text-xs font-bold text-zinc-900 truncate">${u.nama}</span>
               <span class="block text-[10px] text-zinc-500">${AK_ROLE_LABEL[u.peran]}</span></span>`
            : '';
    }

    const peranInfo = document.getElementById('ak-role-info');
    if (peranInfo) {
        peranInfo.textContent = !u ? ''
            : u.peran === 'operator'
                ? 'Kamu Operator: terima kode kiriman, balas chat, dan pantau stok.'
                : 'Kamu Petugas: scan produk lalu kirim kodenya ke Syarif Operator.';
    }

    akRenderOrders();
    akRenderChat();
    akRenderScanQuickList();
    akRenderProducts();
    akRenderLog();
    akRenderSyncStatus();
    akNotifyIncoming();
    akRenderNavBadges();

    const gate = document.getElementById('market-gate');
    if (gate) gate.classList.toggle('hidden', !!u);
}

/* --------------------------------------------------- kamera (scan barcode) */
const AK_CAM = { stream: null, raf: 0, detector: null, canvas: null, frame: 0 };

/* --------------------------------------------------------- pemindaian gambar */
function akCanvasFor(src, maxSide) {
    const w = src.videoWidth || src.naturalWidth || src.width;
    const h = src.videoHeight || src.naturalHeight || src.height;
    if (!w || !h) return null;
    const scale = Math.min(1, maxSide / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    return canvas;
}

/**
 * Membaca kode dari gambar (video/canvas/img):
 * 1) barcode 1D (EAN-13/EAN-8/UPC/Code-128/Code-39) — kasus barcode produk kemasan,
 * 2) QR (jsQR) — untuk label QR.
 * Keduanya offline, tanpa layanan Google.
 */
function akDecodeImage(src, maxSide) {
    const canvas = akCanvasFor(src, maxSide || 900);
    if (!canvas) return '';
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let image = null;
    try {
        image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    } catch (e) {
        return '';
    }
    // 1) barcode batang
    try {
        if (window.AKBarcode && window.AKBarcode.decode) {
            const code = window.AKBarcode.decode(image);
            if (code) return code;
        }
    } catch (e) {}
    // 2) QR
    try {
        const jsQR = window.jsQR || (typeof jsQR !== 'undefined' ? jsQR : null);
        if (jsQR) {
            const qr = jsQR(image.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
            if (qr && qr.data) return qr.data;
        }
    } catch (e) {}
    return '';
}

function akTerapkanKode(kode, sumber) {
    const value = String(kode || '').trim();
    if (!value) return false;
    document.getElementById('scan-kode').value = value;
    akIsiProdukDariKode();
    akStopCamera();
    notify((sumber || 'Kode') + ' terbaca: ' + value);
    return true;
}

/* Scan dari foto galeri (bila kamera sulit fokus / barcode kecil). */
function akPilihFotoBarcode() {
    const input = document.getElementById('scan-photo-input');
    if (!input) return;
    input.value = '';
    input.click();
}

function akScanDariFoto(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => notify('Gagal membaca foto');
    reader.onload = () => {
        const img = new Image();
        img.onerror = () => notify('Berkas bukan gambar');
        img.onload = () => {
            const kode = akDecodeImage(img, 1400);
            if (!kode) {
                notify('Barcode tidak terbaca — coba foto lebih dekat/terang, atau ketik kodenya');
                return;
            }
            akTerapkanKode(kode, 'Barcode');
        };
        img.src = reader.result;
    };
    reader.readAsDataURL(file);
}

function akKameraDidukung() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

function akOpenCamera() {
    if (!akKameraDidukung()) {
        notify('Kamera tidak tersedia — ketik kode produk manual');
        return;
    }
    const box = document.getElementById('scan-camera-box');
    const video = document.getElementById('scan-video');
    if (!box || !video) return;
    box.classList.remove('hidden');
    navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false
        })
        .then(stream => {
            AK_CAM.stream = stream;
            video.srcObject = stream;
            video.setAttribute('playsinline', 'true');
            return video.play().catch(() => {});
        })
        .then(() => {
            // Pemindai cadangan (EAN/Code-128/Code-39/QR) selalu aktif, jadi HP tanpa
            // BarcodeDetector tetap bisa scan barcode produk.
            if (window.BarcodeDetector) {
                try {
                    window.BarcodeDetector.getSupportedFormats().then(list => {
                        const didukung = Array.isArray(list) && list.some(f => /ean|upc|code/i.test(f));
                        AK_CAM.detector = didukung ? new window.BarcodeDetector() : null;
                    }).catch(() => { AK_CAM.detector = null; });
                } catch (e) {
                    AK_CAM.detector = null;
                }
            }
            akScanLoop();
        })
        .catch(() => {
            akStopCamera();
            notify('Izin kamera ditolak — ketik kode produk manual');
        });
}

function akScanLoop() {
    const video = document.getElementById('scan-video');
    const box = document.getElementById('scan-camera-box');
    if (!video || !box || box.classList.contains('hidden')) return;
    AK_CAM.frame++;

    // 1) BarcodeDetector bawaan HP (kalau ada & mendukung) — cepat bila tersedia.
    if (AK_CAM.detector && video.readyState >= 2) {
        AK_CAM.detector.detect(video).then(codes => {
            if (codes && codes.length) {
                const value = codes[0].rawValue || '';
                if (value && !document.getElementById('scan-kode').value) {
                    akTerapkanKode(value, 'Barcode');
                }
            }
        }).catch(() => {});
    }

    // 2) Decoder offline sendiri (EAN-13/8, UPC, Code-128, Code-39, QR) — SELALU jalan,
    //    jadi barcode batang tetap terbaca walau HP tidak punya BarcodeDetector.
    if (video.readyState >= 2 && AK_CAM.frame % 2 === 0) {
        const kode = akDecodeImage(video, 900);
        if (kode) return;   // akTerapkanKode() sudah menghentikan kamera
    }
    AK_CAM.raf = setTimeout(akScanLoop, 350);
}

function akStopCamera() {
    if (AK_CAM.raf) {
        clearTimeout(AK_CAM.raf);
        AK_CAM.raf = 0;
    }
    if (AK_CAM.stream) {
        try { AK_CAM.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
        AK_CAM.stream = null;
    }
    const video = document.getElementById('scan-video');
    if (video) { try { video.pause(); video.srcObject = null; } catch (e) {} }
    const box = document.getElementById('scan-camera-box');
    if (box) box.classList.add('hidden');
    AK_CAM.detector = null;
}

/* ------------------------------------------------------------ tab & sambungan */
function akOpenMarket() {
    switchTab('market');
    akRenderAll();
    akMarkRead();
}

function akOpenChat() {
    switchTab('chat');
    akRenderChat();
    akMarkRead();
}

/* Simpan setelan server/kode ruang dari Pengaturan. */
function akSimpanSyncSetting() {
    const base = document.getElementById('set-sync-base');
    const room = document.getElementById('set-sync-room');
    if (base) store.market.syncBase = base.value.trim() || AK_SYNC.base;
    if (room) store.market.room = (room.value.trim() || AK_SYNC.room).toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    saveStore();
    akStopSync();
    akStartSync();
    notify('Kode ruang & server disimpan');
}

function akResetMarket() {
    if (!confirm('Hapus semua data scan, kiriman kode, dan chat lokal?')) return;
    store.market = marketDefaults();
    store.market.user = akUser() ? store.market.user : null;
    store.market.user = null;
    saveStore();
    akRenderAll();
    notify('Data scan & chat dibersihkan');
}
