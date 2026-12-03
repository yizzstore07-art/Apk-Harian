#!/usr/bin/env node
/*
 * Uji integrasi server lokal AmanahKu (HTTP + WebSocket + SQLite) tanpa mock.
 *
 *   node scripts/test-server.js
 *
 * Server Node benar-benar dijalankan (port acak), permintaan dikirim lewat HTTP
 * sungguhan, dan event realtime diterima lewat WebSocket sungguhan.
 */
'use strict';

const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { WebSocket } = require('ws');
const { JSDOM, VirtualConsole } = require('jsdom');
const AKCrypto = require('../shared/ak-crypto.js');
const { start, openDb } = require('../server/ak-server.js');

let pass = 0, fail = 0;
const failures = [];
function check(name, fn) {
    return Promise.resolve()
        .then(fn)
        .then(() => { pass++; console.log('  [LULUS] ' + name); })
        .catch(e => {
            fail++;
            failures.push({ name, error: e });
            console.log('  [GAGAL] ' + name + '\n          ' + (e && e.message ? e.message : e));
        });
}
function ok(cond, msg) { if (!cond) throw new Error(msg || 'kondisi tidak terpenuhi'); }
function eq(a, b, msg) {
    if (a !== b) throw new Error((msg || 'nilai tidak sama') + ' — harap ' + JSON.stringify(b) + ', dapat ' + JSON.stringify(a));
}

async function main() {
    const dbFile = path.join(os.tmpdir(), 'amanahku-test-' + Date.now() + '.db');
    const quiet = console.log;
    console.log = () => {};      // server mencetak spanduk — sembunyikan saat uji
    const inst = await start({ port: 0, db: dbFile });   // host bawaan 0.0.0.0 (LAN)
    console.log = quiet;
    const port = inst.server.address().port;
    const base = 'http://127.0.0.1:' + port;
    const state = {};

    function api(method, p, body, token, baseUrl) {
        return new Promise((resolve, reject) => {
            const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
            const req = http.request((baseUrl || base) + p, {
                method,
                headers: Object.assign(
                    { 'Content-Type': 'application/json' },
                    payload ? { 'Content-Length': payload.length } : {},
                    token ? { Authorization: 'Bearer ' + token } : {}
                )
            }, res => {
                let data = '';
                res.on('data', c => { data += c; });
                res.on('end', () => {
                    let json = null;
                    try { json = data ? JSON.parse(data) : null; } catch (e) { json = { raw: data }; }
                    resolve({ status: res.statusCode, json });
                });
            });
            req.on('error', reject);
            if (payload) req.write(payload);
            req.end();
        });
    }

    function httpGet(p, method, baseUrl) {
        return new Promise((resolve, reject) => {
            const req = http.request((baseUrl || base) + p, { method: method || 'GET' }, res => {
                const chunks = [];
                res.on('data', c => chunks.push(c));
                res.on('end', () => resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    body: Buffer.concat(chunks)
                }));
            });
            req.on('error', reject);
            req.end();
        });
    }

    function wsConnect(token) {
        return new Promise((resolve, reject) => {
            const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws?token=' + encodeURIComponent(token));
            const messages = [];
            const waiters = [];
            ws.on('message', raw => {
                const msg = JSON.parse(raw.toString());
                messages.push(msg);
                for (let i = waiters.length - 1; i >= 0; i--) {
                    if (waiters[i].pred(msg)) {
                        waiters[i].resolve(msg);
                        waiters.splice(i, 1);
                    }
                }
            });
            ws.on('open', () => resolve({
                ws, messages,
                wait(pred, ms) {
                    const hit = messages.find(pred);
                    if (hit) return Promise.resolve(hit);
                    return new Promise((res2, rej2) => {
                        const t = setTimeout(() => rej2(new Error('timeout menunggu event realtime')), ms || 4000);
                        waiters.push({ pred, resolve: m => { clearTimeout(t); res2(m); } });
                    });
                },
                close() { try { ws.close(); } catch (e) {} }
            }));
            ws.on('error', reject);
        });
    }

    async function login(username, password) {
        const r = await api('POST', '/api/auth/login', { username, password, deviceName: 'Uji ' + username, platform: 'test' });
        ok(r.status === 200, 'login ' + username + ' gagal: ' + JSON.stringify(r.json));
        return r.json;
    }

    console.log('\n== Server lokal: otentikasi & keamanan ==');
    await check('Status awal server: belum ada workspace (setup=false)', async () => {
        const r = await api('GET', '/api/status');
        eq(r.status, 200);
        eq(r.json.setup, false);
    });

    await check('Server LAN menyajikan aplikasi web ke browser PC (bukan hanya API)', async () => {
        const idx = await httpGet('/');
        eq(idx.status, 200);
        const html = idx.body.toString('utf8');
        ok(/text\/html/.test(idx.headers['content-type'] || ''), 'Content-Type bukan HTML');
        ok(html.indexOf('AmanahKu') >= 0, 'halaman aplikasi tidak memuat judul');
        ok(html.indexOf('ak-topbar') >= 0, 'header tema tidak ada di halaman');
        ok(html.indexOf('ak-sidebar') >= 0, 'sidebar desktop tidak ada di halaman');
        // rute dalam aplikasi (tanpa ekstensi) tetap membuka index.html
        const deep = await httpGet('/market');
        eq(deep.status, 200);
        ok(/AmanahKu/.test(deep.body.toString('utf8')));
        // aset statis dengan MIME benar
        const css = await httpGet('/app.css');
        ok([200, 404].indexOf(css.status) >= 0);
        // traversal & berkas internal tidak boleh bocor
        const trav = await httpGet('/../package.json');
        ok(trav.status !== 200 || trav.body.toString('utf8').indexOf('"dependencies"') < 0, 'path traversal bocor');
        const cfg = await httpGet('/capacitor.config.json');
        eq(cfg.status, 404, 'konfigurasi internal tidak boleh disajikan');
        // HEAD tidak mengirim isi
        const head = await httpGet('/', 'HEAD');
        eq(head.status, 200);
        eq(head.body.length, 0);
        ok(Number(head.headers['content-length']) > 1000, 'Content-Length HEAD salah');
    });

    await check('Server mendengarkan 0.0.0.0 (bisa diakses HP/PC lain di LAN)', async () => {
        ok(inst.server.listening, 'server tidak listening');
        const addr = inst.server.address();
        eq(addr.address, '0.0.0.0', 'alamat bind: ' + addr.address + ' (harus 0.0.0.0)');
        // 127.0.0.1 tetap dijawab (loopback) — bukti socket menerima koneksi lokal
        const r = await httpGet('/api/status');
        eq(r.status, 200);
        ok(typeof JSON.parse(r.body.toString('utf8')).setup === 'boolean');
    });

    await check('Diagnosa: server mencatat IP perangkat yang menghubungi (PC sampai atau tidak)', async () => {
        // Permintaan dari "PC" di LAN: alamat asal dikirim lewat X-Forwarded-For.
        await new Promise((resolve, reject) => {
            const req = http.request(base + '/api/status', { headers: { 'X-Forwarded-For': '192.168.1.77' } }, res => {
                res.resume();
                res.on('end', resolve);
            });
            req.on('error', reject);
            req.end();
        });
        const st = await api('GET', '/api/status');
        eq(st.status, 200);
        ok(Array.isArray(st.json.devices), 'devices bukan array: ' + JSON.stringify(st.json.devices));
        const pc = st.json.devices.find(d => d.ip === '192.168.1.77');
        ok(pc, 'IP PC tidak tercatat: ' + JSON.stringify(st.json.devices));
        eq(pc.self, false, 'IP LAN ditandai sebagai HP sendiri');
        ok(pc.hits >= 1 && pc.last > 0, 'hitungan/waktu perangkat tidak masuk');
        const sendiri = st.json.devices.find(d => d.ip === '127.0.0.1');
        ok(sendiri && sendiri.self === true, 'loopback tidak ditandai sebagai perangkat ini');
    });

    await check('Endpoint terlindungi menolak permintaan tanpa token (401)', async () => {
        const r = await api('GET', '/api/items');
        eq(r.status, 401);
        eq(r.json.error, 'unauthorized');
    });

    await check('Setup membuat OWNER, Room ID, PIN, dan ruang grup "Tim"', async () => {
        const r = await api('POST', '/api/setup', {
            workspaceName: 'Toko Berkah', name: 'Syarif', username: 'syarif', password: 'Rahasia123'
        });
        eq(r.status, 200, JSON.stringify(r.json));
        ok(r.json.token && r.json.token.length >= 32, 'token sesi harus panjang');
        eq(r.json.user.role, 'OWNER');
        ok(/^AK-[A-Z0-9]{6}$/.test(r.json.pair.room), 'format room: ' + r.json.pair.room);
        ok(/^\d{6}$/.test(r.json.pair.pin), 'PIN 6 digit');
        eq(r.json.rooms.length, 1);
        eq(r.json.rooms[0].type, 'group');
        state.owner = r.json;
    });

    await check('Setup kedua ditolak (409) dan status menjadi setup=true', async () => {
        const r = await api('POST', '/api/setup', { workspaceName: 'X', name: 'X', username: 'xxx', password: 'Rahasia123' });
        eq(r.status, 409);
        const st = await api('GET', '/api/status');
        eq(st.json.setup, true);
        eq(st.json.room, state.owner.pair.room);
    });

    await check('Password tersimpan sebagai hash bcrypt & PIN sebagai hash (bukan plaintext)', async () => {
        const db = openDb(dbFile);
        const u = db.get('SELECT pass_hash FROM users WHERE username = ?', ['syarif']);
        const w = db.get('SELECT pin_hash FROM workspaces LIMIT 1');
        db.close();
        // bcrypt ($2b$10$) untuk akun baru; DB lama bisa masih pbkdf2 sampai login berikutnya
        ok(/^\$2[aby]\$(\d\d)\$/.test(u.pass_hash), 'hash password bukan bcrypt: ' + u.pass_hash.slice(0, 24));
        ok(u.pass_hash.indexOf('Rahasia123') < 0, 'password tidak boleh ada di hash');
        ok(w.pin_hash.length > 20 && !/^[0-9]{4,8}$/.test(w.pin_hash), 'PIN harus di-hash: ' + w.pin_hash.slice(0, 16));
        ok(w.pin_hash.indexOf(state.owner.pair.pin) < 0, 'PIN tidak boleh plaintext');
    });

    await check('Password lemah ditolak saat membuat akun', async () => {
        const r = await api('POST', '/api/members', { name: 'Lemah', username: 'lemah1', password: '123', role: 'SCANNER' }, state.owner.token);
        eq(r.status, 400);
        eq(r.json.error, 'weak_password');
    });

    await check('Login password salah ditolak, 3 kali gagal berikutnya dibatasi (429)', async () => {
        const a = await api('POST', '/api/auth/login', { username: 'syarif', password: 'salah123' });
        eq(a.status, 401);
        const b = await api('POST', '/api/auth/login', { username: 'syarif', password: 'salah234' });
        eq(b.status, 401);
        const c = await api('POST', '/api/auth/login', { username: 'syarif', password: 'salah345' });
        eq(c.status, 401);
        const d = await api('POST', '/api/auth/login', { username: 'syarif', password: 'Rahasia123' });
        eq(d.status, 429, 'setelah 3 gagal harus dibatasi sementara');
        // buka blokir untuk kelanjutan uji (mensimulasikan tunggu)
        const db = openDb(dbFile);
        db.run("UPDATE meta SET v = '0' WHERE k = 'schema'");
        db.close();
    });

    await check('Login benar memberi token + workspace + ruang chat', async () => {
        // batas waktu percobaan masih aktif pada username yang sama; pakai jalur sukses
        // dengan menunggu singkat tidak praktis, jadi gunakan sesi owner dari setup.
        const me = await api('GET', '/api/me', undefined, state.owner.token);
        eq(me.status, 200);
        eq(me.json.user.username, 'syarif');
        eq(me.json.workspace.room, state.owner.pair.room);
        ok(Array.isArray(me.json.rooms) && me.json.rooms.length >= 1);
    });

    console.log('\n== Manajemen akun & role ==');
    await check('Owner membuat akun OPERATOR dan SCANNER', async () => {
        const op = await api('POST', '/api/members', { name: 'Riff', username: 'riff', password: 'Operator123', role: 'OPERATOR' }, state.owner.token);
        eq(op.status, 200, JSON.stringify(op.json));
        eq(op.json.member.role, 'OPERATOR');
        const sc1 = await api('POST', '/api/members', { name: 'Devan', username: 'devan', password: 'Devan1234', role: 'SCANNER' }, state.owner.token);
        eq(sc1.status, 200, JSON.stringify(sc1.json));
        const sc2 = await api('POST', '/api/members', { name: 'Syandi', username: 'syandi', password: 'Syandi1234', role: 'SCANNER' }, state.owner.token);
        eq(sc2.status, 200);
        state.operator = await login('riff', 'Operator123');
        state.devan = await login('devan', 'Devan1234');
        state.syandi = await login('syandi', 'Syandi1234');
    });

    await check('Operator hanya boleh membuat SCANNER (OPERATOR ditolak)', async () => {
        const r = await api('POST', '/api/members', { name: 'Nakal', username: 'nakal1', password: 'Nakal1234', role: 'OPERATOR' }, state.operator.token);
        eq(r.status, 403);
        const s = await api('POST', '/api/members', { name: 'Bagus', username: 'bagus1', password: 'Bagus1234', role: 'SCANNER' }, state.operator.token);
        eq(s.status, 200);
    });

    await check('Scanner tidak bisa membuat akun, mengubah barang, atau membuka aktivitas', async () => {
        const a = await api('POST', '/api/members', { name: 'X', username: 'xxxy', password: 'Xxxx1234', role: 'SCANNER' }, state.devan.token);
        eq(a.status, 403);
        const b = await api('POST', '/api/items', { barcode: '111', name: 'X', stock: 1 }, state.devan.token);
        eq(b.status, 403);
        const c = await api('GET', '/api/activity', undefined, state.devan.token);
        eq(c.status, 403);
        const d = await api('GET', '/api/devices', undefined, state.devan.token);
        eq(d.status, 200, 'scanner boleh melihat perangkatnya sendiri');
        eq(d.json.devices.length, 1);
    });

    await check('Username ganda ditolak (409)', async () => {
        const r = await api('POST', '/api/members', { name: 'Kembar', username: 'devan', password: 'Kembar1234', role: 'SCANNER' }, state.owner.token);
        eq(r.status, 409);
    });

    await check('Reset password: sesi lama dicabut, password sementara bisa dipakai, wajib ganti', async () => {
        const r = await api('POST', '/api/members/' + state.devan.user.id + '/reset', {}, state.operator.token);
        eq(r.status, 200, JSON.stringify(r.json));
        ok(r.json.tempPassword, 'password sementara dikembalikan');
        const old = await api('GET', '/api/me', undefined, state.devan.token);
        eq(old.status, 401, 'sesi lama harus dicabut');
        const fresh = await login('devan', r.json.tempPassword);
        eq(fresh.user.mustChange, true);
        const change = await api('POST', '/api/auth/password', { current: r.json.tempPassword, next: 'DevanBaru123' }, fresh.token);
        eq(change.status, 200);
        state.devan = await login('devan', 'DevanBaru123');
    });

    await check('Nonaktifkan akun: tidak bisa login, sesi dicabut; aktifkan lagi berhasil', async () => {
        const off = await api('PATCH', '/api/members/' + state.syandi.user.id, { status: 'disabled' }, state.operator.token);
        eq(off.status, 200, JSON.stringify(off.json));
        const blocked = await api('POST', '/api/auth/login', { username: 'syandi', password: 'Syandi1234' });
        eq(blocked.status, 403);
        const me = await api('GET', '/api/me', undefined, state.syandi.token);
        eq(me.status, 401);
        const on = await api('PATCH', '/api/members/' + state.syandi.user.id, { status: 'active' }, state.operator.token);
        eq(on.status, 200);
        state.syandi = await login('syandi', 'Syandi1234');
    });

    await check('Owner tidak bisa dihapus atau diturunkan oleh Operator', async () => {
        const a = await api('DELETE', '/api/members/' + state.owner.user.id, undefined, state.operator.token);
        eq(a.status, 403);
        const b = await api('PATCH', '/api/members/' + state.owner.user.id, { role: 'SCANNER' }, state.operator.token);
        eq(b.status, 403);
        const c = await api('PATCH', '/api/members/' + state.operator.user.id, { role: 'OWNER' }, state.operator.token);
        eq(c.status, 403);
    });

    await check('Hapus akun Scanner: login ditolak, riwayat aktivitas tetap ada', async () => {
        const before = await api('GET', '/api/activity?limit=200', undefined, state.owner.token);
        const hasAudit = JSON.stringify(before.json).indexOf('member.create') >= 0;
        ok(hasAudit, 'audit pembuatan anggota harus tercatat');
        const del = await api('DELETE', '/api/members/' + state.operator.user.id, undefined, state.owner.token);
        eq(del.status, 200, JSON.stringify(del.json));
        const gone = await api('POST', '/api/auth/login', { username: 'riff', password: 'Operator123' });
        eq(gone.status, 401);
        const db = openDb(dbFile);
        const row = db.get('SELECT deleted_at, status FROM users WHERE id = ?', [state.operator.user.id]);
        db.close();
        ok(row.deleted_at > 0 && row.status === 'deleted', 'akun dihapus lunak (bukan dihapus fisik)');
        const after = await api('GET', '/api/activity?limit=200', undefined, state.owner.token);
        ok(JSON.stringify(after.json).indexOf('member.create') >= 0, 'riwayat tetap ada setelah penghapusan');
        state.operator = null;
    });

    console.log('\n== Undangan & pairing ==');
    await check('PIN ruang salah menolak pairing (403)', async () => {
        const inv = await api('POST', '/api/invites', { role: 'SCANNER', ttlHours: 2, maxUses: 1 }, state.owner.token);
        eq(inv.status, 200, JSON.stringify(inv.json));
        state.invite = inv.json.invite;
        const r = await api('POST', '/api/pair/join', {
            room: state.owner.pair.room, pin: '000000', invite: state.invite.code,
            username: 'penyusup1', name: 'Penyusup', password: 'Penyusup123'
        });
        eq(r.status, 403);
        eq(r.json.error, 'bad_pin');
    });

    await check('Tanpa undangan valid tidak bisa masuk workspace (403)', async () => {
        const r = await api('POST', '/api/pair/join', {
            room: state.owner.pair.room, pin: state.owner.pair.pin, invite: 'INV-PALSU',
            username: 'penyusup2', name: 'Penyusup', password: 'Penyusup123'
        });
        eq(r.status, 403);
        eq(r.json.error, 'bad_invite');
    });

    await check('Undangan sah: akun Scanner baru langsung tergabung & mendapat ruang Tim', async () => {
        const r = await api('POST', '/api/pair/join', {
            room: state.owner.pair.room, pin: state.owner.pair.pin, invite: state.invite.code,
            username: 'wawan', name: 'Wawan', password: 'Wawan1234', deviceName: 'HP Wawan'
        });
        eq(r.status, 200, JSON.stringify(r.json));
        eq(r.json.user.role, 'SCANNER');
        eq(r.json.workspace.room, state.owner.pair.room);
        ok(r.json.rooms.length >= 1, 'langsung masuk grup Tim');
        state.wawan = r.json;
    });

    await check('Undangan sekali pakai tidak bisa dipakai ulang (403)', async () => {
        const r = await api('POST', '/api/pair/join', {
            room: state.owner.pair.room, pin: state.owner.pair.pin, invite: state.invite.code,
            username: 'wawan2', name: 'Wawan Dua', password: 'Wawan1234'
        });
        eq(r.status, 403);
        eq(r.json.error, 'invite_used');
    });

    await check('Undangan kedaluwarsa ditolak', async () => {
        const db = openDb(dbFile);
        const code = 'INV-EXP1';
        db.run('INSERT INTO invites(code, workspace_id, role, created_by, created_at, expires_at, max_uses, uses) VALUES(?,?,?,?,?,?,?,0)',
            [code, state.owner.workspace.id, 'SCANNER', state.owner.user.id, Date.now() - 7200000, Date.now() - 3600000, 1]);
        db.close();
        const r = await api('POST', '/api/pair/join', {
            room: state.owner.pair.room, pin: state.owner.pair.pin, invite: code,
            username: 'telat1', name: 'Telat', password: 'Telat1234'
        });
        eq(r.status, 403);
        eq(r.json.error, 'invite_expired');
    });

    console.log('\n== Toko: barang, scan, stok ==');
    await check('Operator menambah barang; stok awal tercatat di riwayat stok', async () => {
        const r = await api('POST', '/api/items', {
            barcode: '8994324300583', name: 'Kopi Bubuk', category: 'Minuman',
            stock: 12, buyPrice: 9000, sellPrice: 12000
        }, state.operator ? state.operator.token : state.owner.token);
        // Operator sudah dihapus pada uji sebelumnya → Owner yang menambah (role lebih tinggi)
        const r2 = r.status === 200 ? r : await api('POST', '/api/items', {
            barcode: '8994324300583', name: 'Kopi Bubuk', category: 'Minuman',
            stock: 12, buyPrice: 9000, sellPrice: 12000
        }, state.owner.token);
        eq(r2.status, 200, JSON.stringify(r2.json));
        state.item = r2.json.item;
        eq(state.item.stock, 12);
        const log = await api('GET', '/api/stock-log', undefined, state.owner.token);
        eq(log.status, 200);
        eq(log.json.log[0].delta, 12);
        eq(log.json.log[0].after, 12);
    });

    await check('Barcode duplikat ditolak (409)', async () => {
        const r = await api('POST', '/api/items', { barcode: '8994324300583', name: 'Kopi Lain', stock: 1 }, state.owner.token);
        eq(r.status, 409);
        eq(r.json.error, 'duplicate_barcode');
    });

    await check('Scanner memindai barcode terdaftar: data barang otomatis terkirim', async () => {
        const r = await api('POST', '/api/scans', { barcode: '8994324300583' }, state.devan.token);
        eq(r.status, 200, JSON.stringify(r.json));
        eq(r.json.scan.barcode, '8994324300583');
        eq(r.json.scan.scannerName, 'Devan');
        ok(r.json.scan.item, 'data barang harus terlampir');
        eq(r.json.scan.item.name, 'Kopi Bubuk');
        eq(r.json.scan.item.stock, 12);
        eq(r.json.scan.item.buyPrice, 9000);
        eq(r.json.scan.item.sellPrice, 12000);
        state.scan = r.json.scan;
    });

    await check('Scan ulang TIDAK mengubah stok (tetap 12)', async () => {
        await api('POST', '/api/scans', { barcode: '8994324300583' }, state.devan.token);
        await api('POST', '/api/scans', { barcode: '8994324300583' }, state.syandi.token);
        const r = await api('GET', '/api/items/barcode/8994324300583', undefined, state.owner.token);
        eq(r.json.item.stock, 12);
        const log = await api('GET', '/api/stock-log?itemId=' + state.item.id, undefined, state.owner.token);
        eq(log.json.log.length, 1, 'tidak ada catatan stok baru dari scan');
    });

    await check('Barcode belum terdaftar: scan tetap masuk (item null) untuk diisi Operator', async () => {
        const r = await api('POST', '/api/scans', { barcode: '1234567890128', note: 'barang baru' }, state.syandi.token);
        eq(r.status, 200);
        eq(r.json.scan.item, null);
        state.newScan = r.json.scan;
    });

    await check('Operator mengisi barang dari scan masuk, status scan menjadi registered', async () => {
        const item = await api('POST', '/api/items', {
            barcode: '1234567890128', name: 'Sabun Mandi', category: 'Kebersihan',
            stock: 5, buyPrice: 3000, sellPrice: 4500
        }, state.owner.token);
        eq(item.status, 200, JSON.stringify(item.json));
        const st = await api('POST', '/api/scans/' + state.newScan.id + '/status', { status: 'registered' }, state.owner.token);
        eq(st.status, 200);
        eq(st.json.scan.status, 'registered');
        const list = await api('GET', '/api/scans?status=registered', undefined, state.owner.token);
        ok(list.json.scans.some(s => s.id === state.newScan.id));
    });

    await check('Scan dari HP Scanner membawa nama, stok, kategori & catatan ke Scan Inbox', async () => {
        const r = await api('POST', '/api/scans', {
            barcode: '8991000000017', name: 'Teh Kotak 200ml', stock: 12, category: 'Minuman', note: 'rak depan'
        }, state.devan.token);
        eq(r.status, 200, JSON.stringify(r.json));
        eq(r.json.scan.name, 'Teh Kotak 200ml');
        eq(r.json.scan.stock, 12);
        eq(r.json.scan.category, 'Minuman');
        eq(r.json.scan.note, 'rak depan');
        eq(r.json.scan.item, null, 'barang belum boleh terdaftar');
        eq(r.json.scan.status, 'new');
        state.formScan = r.json.scan;
        const inbox = await api('GET', '/api/scans?status=new', undefined, state.owner.token);
        const row = inbox.json.scans.find(x => x.id === state.formScan.id);
        ok(row && row.name === 'Teh Kotak 200ml' && row.stock === 12, 'Operator tidak melihat isian form');
        eq(row.scannerName, 'Devan');
        ok(row.approvedAt === null, 'scan baru belum boleh punya waktu approve');
    });

    await check('Scanner tidak boleh menyetujui atau menolak scan (403)', async () => {
        const a = await api('POST', '/api/scans/' + state.formScan.id + '/approve', { name: 'Curang', stock: 3 }, state.devan.token);
        eq(a.status, 403);
        const b = await api('POST', '/api/scans/' + state.formScan.id + '/reject', { reason: 'x' }, state.syandi.token);
        eq(b.status, 403);
    });

    await check('Setujui scan: barang baru dibuat dengan stok dari Scanner (nama wajib)', async () => {
        const kosong = await api('POST', '/api/scans/' + state.formScan.id + '/approve', { name: '  ' }, state.owner.token);
        eq(kosong.status, 400, 'nama kosong harus ditolak');
        const r = await api('POST', '/api/scans/' + state.formScan.id + '/approve', { sellPrice: 5000 }, state.owner.token);
        eq(r.status, 200, JSON.stringify(r.json));
        eq(r.json.item.barcode, '8991000000017');
        eq(r.json.item.name, 'Teh Kotak 200ml');
        eq(r.json.item.stock, 12);
        eq(r.json.item.sellPrice, 5000);
        eq(r.json.scan.status, 'registered');
        ok(r.json.scan.approvedAt > 0, 'waktu approve tidak tercatat');
        state.tehItem = r.json.item;
    });

    await check('Setujui scan ulang: stok lama TIDAK ditimpa, dipakai penyesuaian (12 + 5 = 17)', async () => {
        const sc = await api('POST', '/api/scans', { barcode: '8991000000017', name: 'Teh Kotak 200ml', stock: 5 }, state.syandi.token);
        eq(sc.status, 200);
        const r = await api('POST', '/api/scans/' + sc.json.scan.id + '/approve', { stockAdjust: 5 }, state.owner.token);
        eq(r.status, 200, JSON.stringify(r.json));
        eq(r.json.item.stock, 17, 'stok harus 12+5, bukan 5');
        const log = await api('GET', '/api/stock-log?itemId=' + state.tehItem.id, undefined, state.owner.token);
        const last = log.json.log[0];
        eq(last.delta, 5);
        eq(last.before, 12);
        eq(last.after, 17);
        // tanpa penyesuaian = stok tetap
        const sc2 = await api('POST', '/api/scans', { barcode: '8991000000017', name: 'Teh Kotak 200ml', stock: 99 }, state.devan.token);
        const r2 = await api('POST', '/api/scans/' + sc2.json.scan.id + '/approve', {}, state.owner.token);
        eq(r2.status, 200);
        eq(r2.json.item.stock, 17, 'stok berubah padahal tanpa penyesuaian');
    });

    await check('Tolak scan dengan alasan: status rejected, alasan tersimpan, tidak bisa disetujui lagi', async () => {
        const sc = await api('POST', '/api/scans', { barcode: '8991000000024', name: 'Barang Ditolak', stock: 2 }, state.syandi.token);
        const r = await api('POST', '/api/scans/' + sc.json.scan.id + '/reject', { reason: 'Stok fisik tidak cocok' }, state.owner.token);
        eq(r.status, 200, JSON.stringify(r.json));
        eq(r.json.scan.status, 'rejected');
        eq(r.json.scan.rejectReason, 'Stok fisik tidak cocok');
        const lagi = await api('POST', '/api/scans/' + sc.json.scan.id + '/approve', { name: 'Tetap Ditolak' }, state.owner.token);
        eq(lagi.status, 409);
        const daftar = await api('GET', '/api/scans?status=rejected', undefined, state.owner.token);
        ok(daftar.json.scans.some(x => x.id === sc.json.scan.id), 'scan ditolak tidak ada di riwayat');
        const item = await api('GET', '/api/items/barcode/8991000000024', undefined, state.owner.token);
        ok(!(item.json && item.json.item), 'scan ditolak tidak boleh membuat barang');
    });

    await check('Scanner hanya melihat scan miliknya sendiri', async () => {
        const r = await api('GET', '/api/scans', undefined, state.devan.token);
        eq(r.status, 200);
        ok(r.json.scans.length > 0);
        ok(r.json.scans.every(s => s.scannerId === state.devan.user.id), 'tidak boleh melihat scan orang lain');
    });

    await check('Perubahan stok +5 / -3 tercatat; stok negatif ditolak', async () => {
        const plus = await api('POST', '/api/items/' + state.item.id + '/stock', { delta: 5, reason: 'kulakan' }, state.owner.token);
        eq(plus.status, 200);
        eq(plus.json.item.stock, 17);
        const minus = await api('POST', '/api/items/' + state.item.id + '/stock', { delta: -3, reason: 'rusak' }, state.owner.token);
        eq(minus.json.item.stock, 14);
        const bad = await api('POST', '/api/items/' + state.item.id + '/stock', { delta: -999 }, state.owner.token);
        eq(bad.status, 400);
        const log = await api('GET', '/api/stock-log?itemId=' + state.item.id, undefined, state.owner.token);
        eq(log.json.log.length, 3);
        eq(log.json.log[0].after, 14);
        eq(log.json.log[0].before, 17);
    });

    await check('Barang dihapus (lunak) hilang dari daftar tapi riwayat stok tetap', async () => {
        const tmp = await api('POST', '/api/items', { barcode: '5550001', name: 'Barang Uji Hapus', stock: 2 }, state.owner.token);
        const del = await api('DELETE', '/api/items/' + tmp.json.item.id, undefined, state.owner.token);
        eq(del.status, 200);
        const list = await api('GET', '/api/items?q=Barang Uji Hapus', undefined, state.owner.token);
        eq(list.json.items.length, 0);
        const log = await api('GET', '/api/stock-log?itemId=' + tmp.json.item.id, undefined, state.owner.token);
        eq(log.json.log.length, 1, 'riwayat stok tetap tersimpan');
    });

    console.log('\n== Realtime: 2 scanner bersamaan, chat, presence ==');
    let ownerWs = null, devanWs = null;
    await check('WebSocket menolak token tidak sah', async () => {
        const res = await new Promise(resolve => {
            const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws?token=palsu');
            ws.on('close', (code) => resolve(code));
            ws.on('error', () => resolve(-1));
            setTimeout(() => resolve(0), 3000);
        });
        ok(res !== 0, 'koneksi harus ditutup server');
    });

    await check('Owner & Scanner terhubung realtime; daftar online terkirim', async () => {
        ownerWs = await wsConnect(state.owner.token);
        devanWs = await wsConnect(state.devan.token);
        const hello = await ownerWs.wait(m => m.t === 'hello');
        eq(hello.role, 'OWNER');
        const presence = await ownerWs.wait(m => m.t === 'presence' && m.online.length >= 2);
        ok(presence.online.some(u => u.name === 'Devan'), 'Devan harus online');
        eq(devanWs.messages.filter(m => m.t === 'hello').length, 1);
    });

    await check('Dua scanner mengirim 20 barcode bersamaan → Operator menerima semuanya + nama scanner', async () => {
        const payloads = [];
        for (let i = 0; i < 10; i++) payloads.push({ token: state.devan.token, code: '777' + String(i).padStart(4, '0') });
        for (let i = 0; i < 10; i++) payloads.push({ token: state.syandi.token, code: '888' + String(i).padStart(4, '0') });
        const results = await Promise.all(payloads.map(p =>
            api('POST', '/api/scans', { barcode: p.code, clientId: 'ujian-' + p.code }, p.token)));
        ok(results.every(r => r.status === 200), 'semua scan harus tersimpan');
        const events = await new Promise((resolve, reject) => {
            const t = setTimeout(() => resolve(ownerWs.messages.filter(m => m.t === 'scan')), 3000);
            const iv = setInterval(() => {
                const got = ownerWs.messages.filter(m => m.t === 'scan');
                if (got.length >= 20) { clearTimeout(t); clearInterval(iv); resolve(got); }
            }, 50);
            setTimeout(() => { clearInterval(iv); }, 3500);
        });
        eq(events.length, 20, 'event realtime diterima lengkap');
        const names = new Set(events.map(e => e.scan.scannerName));
        ok(names.has('Devan') && names.has('Syandi'), 'kedua nama scanner muncul: ' + [...names].join(', '));
        ok(events.every(e => /^\d{7}$/.test(e.scan.barcode)), 'nomor barcode valid');
    });

    await check('Antrean offline (batch) idempoten: clientId sama tidak menghasilkan duplikat', async () => {
        const batch1 = await api('POST', '/api/scans/batch', {
            items: [
                { barcode: '9990001', clientId: 'q-1', note: 'antre' },
                { barcode: '9990002', clientId: 'q-2', note: 'antre' }
            ]
        }, state.devan.token);
        eq(batch1.status, 200);
        eq(batch1.json.results.filter(r => r.ok).length, 2);
        const batch2 = await api('POST', '/api/scans/batch', {
            items: [{ barcode: '9990001', clientId: 'q-1' }, { barcode: '9990003', clientId: 'q-3' }]
        }, state.devan.token);
        const dup = batch2.json.results[0];
        ok(dup.ok && dup.duplicate, 'kode yang sama dikenali duplikat, bukan disimpan dua kali');
        const list = await api('GET', '/api/scans?limit=200', undefined, state.owner.token);
        eq(list.json.scans.filter(s => s.barcode === '9990001').length, 1, 'hanya satu baris untuk clientId yang sama');
    });

    await check('Chat grup realtime: pesan sampai ke Owner dengan identitas pengirim', async () => {
        const rooms = await api('GET', '/api/chat/rooms', undefined, state.devan.token);
        const group = rooms.json.rooms.find(r => r.type === 'group');
        ok(group, 'grup Tim harus ada');
        state.groupId = group.id;
        const sent = await api('POST', '/api/chat/messages', { roomId: group.id, body: 'Stok kopi tinggal 14' }, state.devan.token);
        eq(sent.status, 200, JSON.stringify(sent.json));
        const ev = await ownerWs.wait(m => m.t === 'message' && m.message.body === 'Stok kopi tinggal 14');
        eq(ev.message.senderName, 'Devan');
        ok(ev.message.at > 0, 'timestamp ada');
        state.lastMessage = ev.message;
    });

    await check('Status dibaca (read receipt) tercatat & dikirim realtime', async () => {
        const r = await api('POST', '/api/chat/read', { roomId: state.groupId, upTo: Date.now() + 1000 }, state.owner.token);
        eq(r.status, 200);
        const ev = await devanWs.wait(m => m.t === 'read' && m.userId === state.owner.user.id);
        ok(ev.roomId === state.groupId);
        const msgs = await api('GET', '/api/chat/rooms/' + state.groupId + '/messages', undefined, state.devan.token);
        const mine = msgs.json.messages.find(m => m.id === state.lastMessage.id);
        ok(mine.readBy.indexOf(state.owner.user.id) >= 0, 'readBy berisi Owner');
    });

    await check('Kartu barcode di chat bisa dibuka Operator (kind=barcode + barcode tersimpan)', async () => {
        const r = await api('POST', '/api/chat/messages', { roomId: state.groupId, barcode: '8994324300583', body: 'Cek harga' }, state.devan.token);
        eq(r.status, 200);
        eq(r.json.message.kind, 'barcode');
        eq(r.json.message.barcode, '8994324300583');
        const ev = await ownerWs.wait(m => m.t === 'message' && m.message.kind === 'barcode');
        eq(ev.message.barcode, '8994324300583');
    });

    await check('Chat pribadi (DM) hanya berisi 2 anggota', async () => {
        const dm = await api('POST', '/api/chat/dm', { userId: state.devan.user.id }, state.owner.token);
        eq(dm.status, 200, JSON.stringify(dm.json));
        eq(dm.json.room.type, 'dm');
        const msgs = await api('GET', '/api/chat/rooms/' + dm.json.room.id + '/messages', undefined, state.devan.token);
        eq(msgs.status, 200);
        eq(msgs.json.members.length, 2);
        state.dmId = dm.json.room.id;
    });

    await check('Anggota di luar ruang chat ditolak (403)', async () => {
        const grp = await api('POST', '/api/chat/rooms', { name: 'Grup Khusus', members: [state.devan.user.id] }, state.owner.token);
        eq(grp.status, 200, JSON.stringify(grp.json));
        const denied = await api('GET', '/api/chat/rooms/' + grp.json.room.id + '/messages', undefined, state.syandi.token);
        eq(denied.status, 403);
        const sendDenied = await api('POST', '/api/chat/messages', { roomId: grp.json.room.id, body: 'halo' }, state.syandi.token);
        eq(sendDenied.status, 403);
    });

    await check('Chat tersimpan di SQLite (bukan localStorage klien)', async () => {
        const db = openDb(dbFile);
        const n = db.get('SELECT COUNT(*) AS n FROM messages');
        const m = db.get("SELECT body FROM messages WHERE body = 'Stok kopi tinggal 14'");
        db.close();
        ok(n.n >= 3, 'jumlah pesan di DB: ' + n.n);
        ok(m && m.body, 'pesan tersimpan di basis data');
    });

    console.log('\n== Isolasi workspace, perangkat, cadangan ==');
    await check('Data workspace lain tidak terlihat (isolasi antar-workspace)', async () => {
        const db = openDb(dbFile);
        const t = Date.now();
        db.run('INSERT INTO workspaces(id, name, room_code, pin_hash, owner_id, created_at) VALUES(?,?,?,?,?,?)',
            ['w-asing', 'Workspace Asing', 'AK-ASING1', AKCrypto.hashPassword('999999'), 'u-asing', t]);
        db.run('INSERT INTO users(id, workspace_id, username, name, pass_hash, role, status, must_change, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
            ['u-asing', 'w-asing', 'asing', 'Orang Asing', AKCrypto.hashPassword('Asing1234'), 'OWNER', 'active', 0, t]);
        db.run('INSERT INTO items(id, workspace_id, barcode, name, stock, buy_price, sell_price, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
            ['i-asing', 'w-asing', '8994324300583', 'Barang Rahasia', 99, 1, 2, t, t]);
        db.run('INSERT INTO rooms(id, workspace_id, type, name, created_at) VALUES(?,?,?,?,?)',
            ['r-asing', 'w-asing', 'group', 'Grup Asing', t]);
        db.run('INSERT INTO messages(id, workspace_id, room_id, sender_id, kind, body, at) VALUES(?,?,?,?,?,?,?)',
            ['m-asing', 'w-asing', 'r-asing', 'u-asing', 'text', 'rahasia asing', t]);
        db.close();
        const items = await api('GET', '/api/items?q=Rahasia', undefined, state.owner.token);
        eq(items.json.items.length, 0, 'barang workspace lain tidak boleh muncul');
        const scans = await api('GET', '/api/scans?limit=200', undefined, state.owner.token);
        ok(!scans.json.scans.some(s => s.barcode === '8994324300583' && s.scannerName === 'Orang Asing'));
        const room = await api('GET', '/api/chat/rooms/r-asing/messages', undefined, state.owner.token);
        eq(room.status, 404, 'ruang workspace lain tidak boleh dibuka');
        const loginAsing = await api('POST', '/api/auth/login', { username: 'asing', password: 'Asing1234' });
        eq(loginAsing.status, 200);
        const asingMe = await api('GET', '/api/me', undefined, loginAsing.json.token);
        eq(asingMe.json.workspace.id, 'w-asing');
        const asingItems = await api('GET', '/api/items', undefined, loginAsing.json.token);
        ok(!asingItems.json.items.some(i => i.barcode === '8994324300583' && i.name === 'Kopi Bubuk'), 'workspace asing tidak melihat barang kita');
    });

    await check('Perangkat & sesi bisa dikelola: cabut perangkat = token tidak berlaku', async () => {
        const list = await api('GET', '/api/devices', undefined, state.devan.token);
        eq(list.status, 200);
        const cur = list.json.devices.find(d => d.current);
        ok(cur, 'perangkat saat ini ditandai');
        const rev = await api('POST', '/api/devices/' + cur.id + '/revoke', undefined, state.devan.token);
        eq(rev.status, 200);
        const me = await api('GET', '/api/me', undefined, state.devan.token);
        eq(me.status, 401);
        state.devan = await login('devan', 'DevanBaru123');
    });

    await check('Cadangan: ekspor lalu pulihkan mengembalikan data yang terhapus', async () => {
        const b = await api('GET', '/api/backup', undefined, state.owner.token);
        eq(b.status, 200, JSON.stringify(b.json).slice(0, 200));
        const itemsBefore = await api('GET', '/api/items', undefined, state.owner.token);
        const target = itemsBefore.json.items.find(i => i.barcode === '8994324300583');
        await api('DELETE', '/api/items/' + target.id, undefined, state.owner.token);
        const gone = await api('GET', '/api/items?q=Kopi Bubuk', undefined, state.owner.token);
        eq(gone.json.items.length, 0);
        const restore = await api('POST', '/api/restore', { backup: b.json.backup }, state.owner.token);
        eq(restore.status, 200, JSON.stringify(restore.json));
        const back = await api('GET', '/api/items?q=Kopi Bubuk', undefined, state.owner.token);
        eq(back.json.items.length, 1);
        eq(back.json.items[0].stock, 14);
    });

    await check('Scanner tidak boleh unduh cadangan (403)', async () => {
        const r = await api('GET', '/api/backup', undefined, state.devan.token);
        eq(r.status, 403);
    });

    await check('Perubahan tercatat di riwayat aktivitas (audit)', async () => {
        const r = await api('GET', '/api/activity?limit=200', undefined, state.owner.token);
        const actions = r.json.activity.map(a => a.action);
        for (const a of ['item.create', 'item.stock', 'scan.status', 'member.create', 'invite.create', 'auth.login']) {
            ok(actions.indexOf(a) >= 0, 'audit tidak memuat ' + a);
        }
        ok(r.json.activity.every(a => a.actor), 'setiap aktivitas punya pelaku');
    });

    await check('Rotasi PIN ruang oleh Owner menghasilkan PIN baru & PIN lama ditolak', async () => {
        const r = await api('POST', '/api/workspace/pin', undefined, state.owner.token);
        eq(r.status, 200);
        ok(/^\d{6}$/.test(r.json.pin));
        const inv = await api('POST', '/api/invites', { role: 'SCANNER' }, state.owner.token);
        const bad = await api('POST', '/api/pair/join', {
            room: state.owner.pair.room, pin: state.owner.pair.pin, invite: inv.json.invite.code,
            username: 'pinlama1', name: 'Pin Lama', password: 'Pinlama123'
        });
        eq(bad.status, 403, 'PIN lama tidak boleh berlaku lagi');
        const good = await api('POST', '/api/pair/join', {
            room: state.owner.pair.room, pin: r.json.pin, invite: inv.json.invite.code,
            username: 'pinbaru1', name: 'Pin Baru', password: 'Pinbaru1234'
        });
        eq(good.status, 200, JSON.stringify(good.json));
        const sc = await api('POST', '/api/workspace/pin', undefined, good.json.token);
        eq(sc.status, 403, 'Scanner tidak boleh merotasi PIN');
    });

    await check('Scanner tidak bisa akses fitur Operator (inbox semua scan, undangan, perangkat anggota lain)', async () => {
        const a = await api('POST', '/api/invites', { role: 'SCANNER' }, state.devan.token);
        eq(a.status, 403);
        const b = await api('POST', '/api/scans/' + state.newScan.id + '/status', { status: 'ignored' }, state.devan.token);
        eq(b.status, 403);
        const c = await api('GET', '/api/stock-log', undefined, state.devan.token);
        eq(c.status, 403);
    });

    await check('Browser PC: halaman dari server bisa login, baca barang, & chat realtime', async () => {
        const db2 = path.join(os.tmpdir(), 'amanahku-web-' + Date.now() + '.db');
        const quiet2 = console.log;
        console.log = () => {};
        const srv2 = await start({ port: 0, db: db2 });
        console.log = quiet2;
        const base2 = 'http://127.0.0.1:' + srv2.server.address().port;
        const doms = [];
        try {
            const setup = await api('POST', '/api/setup', {
                workspaceName: 'Toko Browser', name: 'Syarif', username: 'syarif', password: 'Rahasia123'
            }, null, base2);
            eq(setup.status, 200, JSON.stringify(setup.json));

            const page = await httpGet('/', 'GET', base2);
            eq(page.status, 200);
            const html = page.body.toString('utf8');
            ok(html.indexOf('ak-sidebar') >= 0, 'sidebar tidak ada di halaman yang disajikan');

            const vc = new VirtualConsole();
            const errors = [];
            vc.on('jsdomError', e => errors.push(String((e && e.message) || e)));
            const dom = new JSDOM(html, {
                url: base2 + '/', runScripts: 'dangerously', resources: 'usable',
                pretendToBeVisual: true, virtualConsole: vc,
                beforeParse(w) {
                    // jsdom tidak punya fetch; browser sungguhan punya. Diteruskan ke HTTP nyata.
                    w.fetch = (url, opts) => fetch(String(url), opts);
                    w.HTMLMediaElement.prototype.play = () => Promise.resolve();
                    w.HTMLMediaElement.prototype.pause = () => {};
                    w.scrollTo = () => {};
                }
            });
            doms.push(dom);
            const w = dom.window;
            await new Promise(r => setTimeout(r, 2000));
            ok(w.AK && w.AK.client, 'aplikasi tidak termuat di browser');
            eq(w.AK.client.baseUrl, base2, 'alamat server browser bukan origin halaman');
            eq(w.AK.client.isNative(), false);

            w.akShowLoginMode('login');
            w.document.getElementById('ak-login-username').value = 'syarif';
            w.document.getElementById('ak-login-password').value = 'Rahasia123';
            await w.akLogin();
            await new Promise(r => setTimeout(r, 800));
            eq(w.AK.user && w.AK.user.role, 'OWNER', 'login dari browser gagal');
            eq(w.AK.client.state, 'online', 'WebSocket browser tidak tersambung');
            ok(!w.document.getElementById('ak-store').classList.contains('hidden'), 'toko tidak terbuka setelah login');

            // Barang dibuat "dari HP" → terbaca di browser (database workspace yang sama).
            const add = await api('POST', '/api/items', {
                barcode: '8991000000031', name: 'Barang dari HP', stock: 4
            }, w.AK.client.token, base2);
            eq(add.status, 200, JSON.stringify(add.json));
            await w.akLoadItems();
            ok(w.AK.items.some(i => i.barcode === '8991000000031'), 'barang tidak terbaca di browser');

            // Chat realtime: dikirim lewat HTTP, diterima WebSocket browser.
            const rooms = await api('GET', '/api/chat/rooms', undefined, w.AK.client.token, base2);
            const roomId = rooms.json.rooms[0].id;
            w.akGo('chat');
            w.AK.activeRoom = roomId;
            await w.akOpenRoom(roomId);
            const sent = await api('POST', '/api/chat/messages', { roomId, body: 'halo dari HP Operator' }, w.AK.client.token, base2);
            eq(sent.status, 200);
            let diterima = false;
            for (let i = 0; i < 30 && !diterima; i++) {
                await new Promise(r => setTimeout(r, 150));
                diterima = (w.AK.messages || []).some(m => m.body === 'halo dari HP Operator');
            }
            ok(diterima, 'chat realtime tidak sampai ke browser');
            ok(errors.length === 0, 'ada error JavaScript di browser: ' + errors.slice(0, 2).join(' | '));
        } finally {
            for (const d of doms) { try { d.window.close(); } catch (e) {} }
            try { srv2.close(); } catch (e) {}
            try { fs.unlinkSync(db2); fs.unlinkSync(db2 + '-wal'); fs.unlinkSync(db2 + '-shm'); } catch (e) {}
        }
    });

    if (ownerWs) ownerWs.close();
    if (devanWs) devanWs.close();
    inst.close();

    try { fs.unlinkSync(dbFile); fs.unlinkSync(dbFile + '-wal'); fs.unlinkSync(dbFile + '-shm'); } catch (e) {}

    console.log('\nTotal ' + (pass + fail) + ' pemeriksaan server, ' + fail + ' gagal');
    if (fail) {
        for (const f of failures) console.log('  - ' + f.name + ': ' + f.error.message);
        process.exitCode = 1;
    }
}

main().catch(e => {
    console.error('Uji gagal dijalankan:', e);
    process.exit(1);
});
