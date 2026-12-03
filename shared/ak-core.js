/*
 * AmanahKu — inti server lokal (auth, workspace, toko, scan, chat).
 *
 * Berkas ini SENGAJA tidak bergantung pada Node maupun Android:
 *   - server/ak-server.js  menjalankannya di Node (http + ws + node:sqlite)
 *   - Android              menjalankannya di WebView lewat jembatan native
 *                          (LocalServer.java: socket HTTP/WS sungguhan + SQLite)
 *
 * Basis data diakses lewat antarmuka kecil:
 *   db.all(sql, params) -> array objek
 *   db.get(sql, params) -> objek | undefined
 *   db.run(sql, params) -> { changes }
 *   db.exec(sql)        -> void
 *
 * Semua fungsi SINKRON supaya aman dipanggil dari jembatan JavascriptInterface.
 */
(function (root, factory) {
    const api = factory(
        typeof module === 'object' && module.exports ? require('./ak-crypto.js') : root.AKCrypto
    );
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.AKCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C) {
    'use strict';

    if (!C) throw new Error('AKCore: AKCrypto belum dimuat');

    const ROLES = { OWNER: 'OWNER', OPERATOR: 'OPERATOR', SCANNER: 'SCANNER' };
    const RANK = { OWNER: 3, OPERATOR: 2, SCANNER: 1 };
    const SESSION_TTL = 365 * 24 * 3600 * 1000; // 1 tahun — login sekali per HP ("permanen")
    const MAX_SCAN_BATCH = 200;

    const SCHEMA = [
        `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`,
        `CREATE TABLE IF NOT EXISTS workspaces (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, room_code TEXT NOT NULL UNIQUE,
            pin_hash TEXT NOT NULL, owner_id TEXT, created_at INTEGER NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY, workspace_id TEXT, username TEXT NOT NULL,
            name TEXT NOT NULL, pass_hash TEXT NOT NULL, role TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active', must_change INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL, created_by TEXT, last_login INTEGER, deleted_at INTEGER)`,
        `CREATE UNIQUE INDEX IF NOT EXISTS ux_users_username ON users(username)`,
        `CREATE TABLE IF NOT EXISTS devices (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, workspace_id TEXT, name TEXT,
            platform TEXT, created_at INTEGER NOT NULL, last_seen INTEGER,
            revoked INTEGER NOT NULL DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY, user_id TEXT NOT NULL, workspace_id TEXT, device_id TEXT,
            created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL,
            revoked INTEGER NOT NULL DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS invites (
            code TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, role TEXT NOT NULL,
            created_by TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
            max_uses INTEGER NOT NULL DEFAULT 1, uses INTEGER NOT NULL DEFAULT 0,
            revoked INTEGER NOT NULL DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS items (
            id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, barcode TEXT NOT NULL,
            name TEXT NOT NULL, category TEXT, stock INTEGER NOT NULL DEFAULT 0,
            buy_price INTEGER NOT NULL DEFAULT 0, sell_price INTEGER NOT NULL DEFAULT 0,
            photo TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
            created_by TEXT, deleted_at INTEGER)`,
        `CREATE UNIQUE INDEX IF NOT EXISTS ux_items_barcode
            ON items(workspace_id, barcode) WHERE deleted_at IS NULL`,
        `CREATE TABLE IF NOT EXISTS stock_log (
            id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, item_id TEXT,
            delta INTEGER NOT NULL, before_qty INTEGER NOT NULL, after_qty INTEGER NOT NULL,
            reason TEXT, actor_id TEXT, at INTEGER NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS scans (
            id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, barcode TEXT NOT NULL,
            scanner_id TEXT, scanner_name TEXT, at INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'new', item_id TEXT, note TEXT,
            client_id TEXT)`,
        `CREATE UNIQUE INDEX IF NOT EXISTS ux_scans_client
            ON scans(workspace_id, client_id) WHERE client_id IS NOT NULL`,
        `CREATE TABLE IF NOT EXISTS rooms (
            id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, type TEXT NOT NULL,
            name TEXT, created_at INTEGER NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS room_members (
            room_id TEXT NOT NULL, user_id TEXT NOT NULL, joined_at INTEGER NOT NULL,
            PRIMARY KEY (room_id, user_id))`,
        `CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, room_id TEXT NOT NULL,
            sender_id TEXT, kind TEXT NOT NULL DEFAULT 'text', body TEXT,
            barcode TEXT, at INTEGER NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS message_reads (
            message_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL,
            PRIMARY KEY (message_id, user_id))`,
        `CREATE TABLE IF NOT EXISTS audit (
            id TEXT PRIMARY KEY, workspace_id TEXT, actor_id TEXT, action TEXT NOT NULL,
            target TEXT, detail TEXT, at INTEGER NOT NULL)`,
        `CREATE INDEX IF NOT EXISTS ix_scans_ws_at ON scans(workspace_id, at)`,
        `CREATE INDEX IF NOT EXISTS ix_messages_room_at ON messages(room_id, at)`,
        `CREATE INDEX IF NOT EXISTS ix_audit_ws_at ON audit(workspace_id, at)`
    ];

    function ApiError(status, code, message) {
        this.name = 'ApiError';
        this.status = status;
        this.code = code;
        this.message = message;
    }
    ApiError.prototype = Object.create(Error.prototype);

    function fail(status, code, message) { throw new ApiError(status, code, message); }

    function str(v, max) {
        if (v === undefined || v === null) return '';
        const s = String(v).trim();
        return max ? s.slice(0, max) : s;
    }

    function int(v, def) {
        const n = parseInt(v, 10);
        return Number.isFinite(n) ? n : (def || 0);
    }

    function nowMs() { return Date.now(); }

    function createCore(opts) {
        const options = opts || {};
        const db = options.db;
        if (!db) throw new Error('AKCore: db wajib diisi');
        const now = options.now || nowMs;
        const onLog = options.log || function () {};

        /* ---------------- skema & migrasi ---------------- */
        function migrate() {
            for (const stmt of SCHEMA) db.exec(stmt);
            const cols = db.all('PRAGMA table_info(scans)').map(r => r.name);
            if (cols.indexOf('client_id') < 0) db.exec('ALTER TABLE scans ADD COLUMN client_id TEXT');
            // Form Scanner: nama + stok + kategori dikirim bersama barcode.
            const scanCols = {
                scan_name: 'TEXT', stock_qty: 'INTEGER', category: 'TEXT',
                reject_reason: 'TEXT', approved_by: 'TEXT', approved_at: 'INTEGER'
            };
            for (const name of Object.keys(scanCols)) {
                if (cols.indexOf(name) < 0) db.exec('ALTER TABLE scans ADD COLUMN ' + name + ' ' + scanCols[name]);
            }
            const ucols = db.all('PRAGMA table_info(users)').map(r => r.name);
            if (ucols.indexOf('deleted_at') < 0) db.exec('ALTER TABLE users ADD COLUMN deleted_at INTEGER');
            db.run('INSERT OR IGNORE INTO meta(k, v) VALUES(?, ?)', ['schema', '1']);
        }

        function audit(workspaceId, actorId, action, target, detail) {
            db.run('INSERT INTO audit(id, workspace_id, actor_id, action, target, detail, at) VALUES(?,?,?,?,?,?,?)',
                ['a' + C.randomToken(8), workspaceId || null, actorId || null, action,
                    target || null, detail ? JSON.stringify(detail).slice(0, 2000) : null, now()]);
        }

        function setting(k, v) {
            if (v === undefined) {
                const row = db.get('SELECT v FROM meta WHERE k = ?', [k]);
                return row ? row.v : null;
            }
            db.run('INSERT INTO meta(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', [k, String(v)]);
        }

        /* ---------------- bentuk data untuk klien ---------------- */
        function publicUser(u) {
            if (!u) return null;
            return {
                id: u.id, username: u.username, name: u.name, role: u.role,
                status: u.status, mustChange: !!u.must_change, createdAt: u.created_at,
                lastLogin: u.last_login || null, workspaceId: u.ws_id || u.workspace_id || null
            };
        }

        function publicWorkspace(w) {
            if (!w) return null;
            return { id: w.id, name: w.name, room: w.room_code, createdAt: w.created_at, ownerId: w.owner_id };
        }

        function publicItem(i) {
            if (!i) return null;
            return {
                id: i.id, barcode: i.barcode, name: i.name, category: i.category || '',
                stock: i.stock, buyPrice: i.buy_price, sellPrice: i.sell_price,
                photo: i.photo || '', createdAt: i.created_at, updatedAt: i.updated_at
            };
        }

        function publicScan(s) {
            if (!s) return null;
            return {
                id: s.id, barcode: s.barcode, scannerId: s.scanner_id, scannerName: s.scanner_name,
                at: s.at, status: s.status, itemId: s.item_id || null, note: s.note || null,
                name: s.scan_name || null, stock: s.stock_qty === null || s.stock_qty === undefined ? null : s.stock_qty,
                category: s.category || null, rejectReason: s.reject_reason || null,
                approvedAt: s.approved_at || null,
                item: s.item_name ? {
                    id: s.item_id, name: s.item_name, stock: s.item_stock,
                    buyPrice: s.item_buy, sellPrice: s.item_sell, category: s.item_category
                } : null
            };
        }

        /* ---------------- sesi & otentikasi ---------------- */
        const throttle = new Map();

        function throttleKey(user, ip) { return (user || '?') + '|' + (ip || '?'); }

        function checkThrottle(key) {
            const t = throttle.get(key);
            if (!t) return;
            if (t.until > now()) {
                const secs = Math.ceil((t.until - now()) / 1000);
                fail(429, 'throttled', 'Terlalu banyak percobaan. Coba lagi dalam ' + secs + ' detik.');
            }
            if (t.until && t.until <= now()) throttle.delete(key);
        }

        function noteFailure(key) {
            const t = throttle.get(key) || { n: 0, until: 0 };
            t.n += 1;
            if (t.n >= 3) {
                t.until = now() + Math.min(300000, 15000 * Math.pow(2, Math.min(5, t.n - 3)));
            }
            throttle.set(key, t);
        }

        function createSession(user, deviceName, platform) {
            const t = now();
            const deviceId = 'd' + C.randomToken(8);
            db.run('INSERT INTO devices(id, user_id, workspace_id, name, platform, created_at, last_seen) VALUES(?,?,?,?,?,?,?)',
                [deviceId, user.id, user.workspace_id, str(deviceName, 60) || 'Perangkat', str(platform, 30) || 'android', t, t]);
            const token = C.randomToken(32);
            db.run('INSERT INTO sessions(token, user_id, workspace_id, device_id, created_at, last_seen, expires_at) VALUES(?,?,?,?,?,?,?)',
                [token, user.id, user.workspace_id, deviceId, t, t, t + SESSION_TTL]);
            return { token, deviceId };
        }

        function sessionUser(token) {
            if (!token) return null;
            const row = db.get(
                `SELECT s.token, s.expires_at, s.revoked AS s_revoked, s.device_id, s.last_seen,
                        u.*, d.revoked AS d_revoked
                   FROM sessions s
                   JOIN users u ON u.id = s.user_id
                   LEFT JOIN devices d ON d.id = s.device_id
                  WHERE s.token = ?`, [token]);
            if (!row) return null;
            if (row.s_revoked || row.d_revoked) return null;
            if (row.expires_at < now()) return null;
            if (row.status !== 'active' || row.deleted_at) return null;
            db.run('UPDATE sessions SET last_seen = ? WHERE token = ?', [now(), token]);
            db.run('UPDATE devices SET last_seen = ? WHERE id = ?', [now(), row.device_id]);
            return { user: row, token, deviceId: row.device_id };
        }

        function requireAuth(req) {
            const s = sessionUser(req.token);
            if (!s) fail(401, 'unauthorized', 'Sesi berakhir. Silakan masuk lagi.');
            if (!s.user.workspace_id) fail(403, 'no_workspace', 'Akun belum tergabung ke workspace.');
            return s;
        }

        function requireRole(s, minRole) {
            if ((RANK[s.user.role] || 0) < RANK[minRole]) {
                fail(403, 'forbidden', 'Hanya ' + minRole + ' yang boleh melakukan ini.');
            }
        }

        function workspaceOf(id) {
            return db.get('SELECT * FROM workspaces WHERE id = ?', [id]);
        }

        /* ---------------- realtime hub ---------------- */
        const hub = {
            clients: new Map(), // connId -> {userId, name, role, wsId, send, onlineAt}
            seq: 0
        };

        function onlineList(wsId) {
            const out = [];
            const seen = {};
            hub.clients.forEach(c => {
                if (c.wsId !== wsId) return;
                if (seen[c.userId]) return;
                seen[c.userId] = 1;
                out.push({ userId: c.userId, name: c.name, role: c.role, at: c.onlineAt });
            });
            return out;
        }

        function sendTo(connId, obj) {
            const c = hub.clients.get(connId);
            if (!c) return;
            try { c.send(obj); } catch (e) { hub.clients.delete(connId); }
        }

        function broadcast(wsId, obj, exceptUserId) {
            hub.clients.forEach((c, id) => {
                if (c.wsId !== wsId) return;
                if (exceptUserId && c.userId === exceptUserId) return;
                sendTo(id, obj);
            });
        }

        function broadcastPresence(wsId) {
            broadcast(wsId, { t: 'presence', online: onlineList(wsId), at: now() });
        }

        /** Dipakai transport (Node ws / Android socket) untuk mendaftarkan klien. */
        function realtimeConnect(params) {
            const token = params && params.token;
            const send = params && params.send;
            const s = sessionUser(token);
            if (!s) {
                try { send({ t: 'error', code: 'unauthorized', message: 'Sesi tidak valid' }); } catch (e) {}
                return null;
            }
            const id = 'c' + (++hub.seq);
            const c = {
                id, userId: s.user.id, name: s.user.name, role: s.user.role,
                wsId: s.user.workspace_id, deviceId: s.deviceId, onlineAt: now(), send
            };
            hub.clients.set(id, c);
            send({
                t: 'hello', userId: c.userId, name: c.name, role: c.role,
                workspace: publicWorkspace(workspaceOf(c.wsId)), online: onlineList(c.wsId), at: now()
            });
            broadcastPresence(c.wsId);
            audit(c.wsId, c.userId, 'realtime.connect', null, { deviceId: s.deviceId });
            return {
                id,
                userId: c.userId,
                message(raw) { handleRealtimeMessage(id, raw); },
                close() {
                    hub.clients.delete(id);
                    broadcastPresence(c.wsId);
                }
            };
        }

        function handleRealtimeMessage(connId, raw) {
            const conn = hub.clients.get(connId);
            if (!conn) return;
            let msg;
            try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
            if (!msg || !msg.t) return;
            if (msg.t === 'ping') {
                sendTo(connId, { t: 'pong', at: now() });
            } else if (msg.t === 'typing') {
                const roomId = str(msg.roomId, 40);
                if (!roomId) return;
                const member = db.get('SELECT 1 AS ok FROM room_members WHERE room_id = ? AND user_id = ?', [roomId, conn.userId]);
                if (!member) return;
                db.all('SELECT user_id FROM room_members WHERE room_id = ?', [roomId]).forEach(r => {
                    broadcastToUser(conn.wsId, r.user_id, {
                        t: 'typing', roomId, userId: conn.userId, name: conn.name
                    }, conn.userId);
                });
            }
        }

        function broadcastToUser(wsId, userId, obj, exceptUserId) {
            hub.clients.forEach((c, id) => {
                if (c.wsId !== wsId || c.userId !== userId) return;
                if (exceptUserId && c.userId === exceptUserId) return;
                sendTo(id, obj);
            });
        }

        function onlineUserIds(wsId) {
            const set = {};
            hub.clients.forEach(c => { if (c.wsId === wsId) set[c.userId] = true; });
            return set;
        }

        /* ---------------- setup & login ---------------- */
        function status() {
            const users = db.get('SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL');
            const ws = db.get('SELECT * FROM workspaces LIMIT 1');
            return {
                ok: true,
                app: 'AmanahKu',
                version: 2,
                setup: !!(users && users.n > 0),
                room: ws ? ws.room_code : null,
                workspaceName: ws ? ws.name : null,
                online: ws ? onlineList(ws.id).length : 0,
                time: now()
            };
        }

        function bootstrap(body, ip) {
            const existing = db.get('SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL');
            if (existing && existing.n > 0) fail(409, 'already_setup', 'Server sudah dikonfigurasi.');
            const workspaceName = str(body.workspaceName, 60) || 'Tim Saya';
            const name = str(body.name, 60);
            const username = str(body.username, 40).toLowerCase();
            const password = String(body.password || '');
            if (!name) fail(400, 'invalid', 'Nama wajib diisi.');
            if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail(400, 'invalid', 'Username 3-40 karakter (huruf kecil, angka, . _ -).');
            const pwProblem = C.passwordProblem(password, username);
            if (pwProblem) fail(400, 'weak_password', pwProblem);

            const t = now();
            const wsId = 'w' + C.randomToken(8);
            const userId = 'u' + C.randomToken(8);
            const room = makeRoomCode();
            const pin = String(C.randomInt(1000000)).padStart(6, '0');
            db.run('INSERT INTO workspaces(id, name, room_code, pin_hash, owner_id, created_at) VALUES(?,?,?,?,?,?)',
                [wsId, workspaceName, room, C.hashPassword(pin), userId, t]);
            db.run('INSERT INTO users(id, workspace_id, username, name, pass_hash, role, status, must_change, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
                [userId, wsId, username, name, C.hashPassword(password), ROLES.OWNER, 'active', 0, t]);
            db.run('UPDATE workspaces SET owner_id = ? WHERE id = ?', [userId, wsId]);

            const groupId = 'r' + C.randomToken(8);
            db.run('INSERT INTO rooms(id, workspace_id, type, name, created_at) VALUES(?,?,?,?,?)',
                [groupId, wsId, 'group', 'Tim ' + workspaceName, t]);
            db.run('INSERT INTO room_members(room_id, user_id, joined_at) VALUES(?,?,?)', [groupId, userId, t]);
            db.run('INSERT INTO messages(id, workspace_id, room_id, sender_id, kind, body, at) VALUES(?,?,?,?,?,?,?)',
                ['m' + C.randomToken(8), wsId, groupId, userId, 'system',
                    'Workspace dibuat. Undang anggota lewat menu Anggota.', t]);
            setting('room_pin_created', t);
            audit(wsId, userId, 'workspace.create', wsId, { name: workspaceName, room });
            const user = db.get('SELECT * FROM users WHERE id = ?', [userId]);
            const session = createSession(user, body.deviceName || 'HP Operator', body.platform || 'android');
            audit(wsId, userId, 'auth.bootstrap', userId, { ip: ip || null });
            return {
                token: session.token,
                user: publicUser(user),
                workspace: publicWorkspace(workspaceOf(wsId)),
                pair: { room, pin },
                rooms: listRooms(user)
            };
        }

        function makeRoomCode() {
            const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
            let code;
            do {
                code = 'AK-';
                for (let i = 0; i < 6; i++) code += alphabet[C.randomInt(alphabet.length)];
            } while (db.get('SELECT 1 AS x FROM workspaces WHERE room_code = ?', [code]));
            return code;
        }

        function login(body, ip) {
            const username = str(body.username, 40).toLowerCase();
            const password = String(body.password || '');
            if (!username || !password) fail(400, 'invalid', 'Username dan password wajib diisi.');
            const key = throttleKey(username, ip);
            checkThrottle(key);
            const user = db.get('SELECT * FROM users WHERE username = ? AND deleted_at IS NULL', [username]);
            if (!user || !C.verifyPassword(password, user.pass_hash)) {
                noteFailure(key);
                audit(user ? user.workspace_id : null, user ? user.id : null, 'auth.login_failed', username, { ip: ip || null });
                fail(401, 'bad_credentials', 'Username atau password salah.');
            }
            if (user.status !== 'active') fail(403, 'disabled', 'Akun dinonaktifkan. Hubungi Operator.');
            if (!user.workspace_id) fail(403, 'no_workspace', 'Akun belum tergabung ke workspace.');
            throttle.delete(key);
            // Hash lama (PBKDF2) ditingkatkan ke bcrypt saat berhasil login — transparan bagi pengguna.
            if (C.needsRehash && C.needsRehash(user.pass_hash) && C.bcryptReady && C.bcryptReady()) {
                try { db.run('UPDATE users SET pass_hash = ? WHERE id = ?', [C.hashPassword(password), user.id]); } catch (e) { /* biarkan hash lama */ }
            }
            db.run('UPDATE users SET last_login = ? WHERE id = ?', [now(), user.id]);
            const session = createSession(user, body.deviceName, body.platform);
            audit(user.workspace_id, user.id, 'auth.login', user.id, { deviceId: session.deviceId, ip: ip || null });
            return {
                token: session.token,
                user: publicUser(user),
                workspace: publicWorkspace(workspaceOf(user.workspace_id)),
                rooms: listRooms(user)
            };
        }

        function logout(s) {
            db.run('UPDATE sessions SET revoked = 1 WHERE token = ?', [s.token]);
            db.run('UPDATE devices SET revoked = 1 WHERE id = ?', [s.deviceId]);
            audit(s.user.workspace_id, s.user.id, 'auth.logout', s.user.id, { deviceId: s.deviceId });
            return { ok: true };
        }

        function changePassword(s, body) {
            const current = String(body.current || '');
            const next = String(body.next || '');
            if (!C.verifyPassword(current, s.user.pass_hash)) fail(400, 'bad_current', 'Password lama salah.');
            const problem = C.passwordProblem(next, s.user.username);
            if (problem) fail(400, 'weak_password', problem);
            if (C.verifyPassword(next, s.user.pass_hash)) fail(400, 'same_password', 'Password baru harus berbeda.');
            db.run('UPDATE users SET pass_hash = ?, must_change = 0 WHERE id = ?', [C.hashPassword(next), s.user.id]);
            audit(s.user.workspace_id, s.user.id, 'auth.password_change', s.user.id, null);
            return { ok: true };
        }

        /* ---------------- undangan / pairing ---------------- */
        function pairPreview(body) {
            const room = str(body.room, 20).toUpperCase();
            const pin = str(body.pin, 12);
            const ws = db.get('SELECT * FROM workspaces WHERE room_code = ?', [room]);
            if (!ws) fail(404, 'room_not_found', 'Room ID tidak ditemukan.');
            if (!C.verifyPassword(pin, ws.pin_hash)) fail(403, 'bad_pin', 'PIN ruang salah.');
            const members = db.get('SELECT COUNT(*) AS n FROM users WHERE workspace_id = ? AND deleted_at IS NULL', [ws.id]);
            return { ok: true, workspaceName: ws.name, room: ws.room_code, members: members.n };
        }

        function createInvite(s, body) {
            requireRole(s, ROLES.OPERATOR);
            const role = str(body.role, 12).toUpperCase() || ROLES.SCANNER;
            if (!RANK[role]) fail(400, 'invalid_role', 'Role tidak dikenal.');
            if (role === ROLES.OWNER) fail(403, 'forbidden', 'Tidak bisa mengundang OWNER.');
            if (s.user.role !== ROLES.OWNER && role !== ROLES.SCANNER) {
                fail(403, 'forbidden', 'Operator hanya boleh mengundang SCANNER.');
            }
            const ttl = Math.max(1, Math.min(24 * 14, int(body.ttlHours, 48)));
            const maxUses = Math.max(1, Math.min(50, int(body.maxUses, 1)));
            const code = 'INV-' + C.randomToken(4).toUpperCase();
            const t = now();
            db.run('INSERT INTO invites(code, workspace_id, role, created_by, created_at, expires_at, max_uses, uses) VALUES(?,?,?,?,?,?,?,0)',
                [code, s.user.workspace_id, role, s.user.id, t, t + ttl * 3600000, maxUses]);
            audit(s.user.workspace_id, s.user.id, 'invite.create', code, { role, ttl, maxUses });
            return { invite: inviteView({ code, role, created_at: t, expires_at: t + ttl * 3600000, max_uses: maxUses, uses: 0 }) };
        }

        function inviteView(i) {
            return {
                code: i.code, role: i.role, createdAt: i.created_at, expiresAt: i.expires_at,
                maxUses: i.max_uses, uses: i.uses, revoked: !!i.revoked
            };
        }

        function listInvites(s) {
            requireRole(s, ROLES.OPERATOR);
            const rows = db.all('SELECT * FROM invites WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50', [s.user.workspace_id]);
            return { invites: rows.map(inviteView) };
        }

        function revokeInvite(s, code) {
            requireRole(s, ROLES.OPERATOR);
            db.run('UPDATE invites SET revoked = 1 WHERE code = ? AND workspace_id = ?', [code, s.user.workspace_id]);
            audit(s.user.workspace_id, s.user.id, 'invite.revoke', code, null);
            return { ok: true };
        }

        function join(body, ip) {
            const room = str(body.room, 20).toUpperCase();
            const pin = str(body.pin, 12);
            const code = str(body.invite, 40).toUpperCase();
            const username = str(body.username, 40).toLowerCase();
            const name = str(body.name, 60);
            const password = String(body.password || '');
            const ws = db.get('SELECT * FROM workspaces WHERE room_code = ?', [room]);
            if (!ws) fail(404, 'room_not_found', 'Room ID tidak ditemukan.');
            if (!C.verifyPassword(pin, ws.pin_hash)) fail(403, 'bad_pin', 'PIN ruang salah.');
            const inv = db.get('SELECT * FROM invites WHERE code = ? AND workspace_id = ?', [code, ws.id]);
            if (!inv || inv.revoked) fail(403, 'bad_invite', 'Undangan tidak valid atau sudah dicabut.');
            if (inv.expires_at < now()) fail(403, 'invite_expired', 'Undangan sudah kedaluwarsa.');
            if (inv.uses >= inv.max_uses) fail(403, 'invite_used', 'Undangan sudah dipakai.');
            if (!name) fail(400, 'invalid', 'Nama wajib diisi.');
            if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail(400, 'invalid', 'Username 3-40 karakter (huruf kecil, angka, . _ -).');
            const pwProblem = C.passwordProblem(password, username);
            if (pwProblem) fail(400, 'weak_password', pwProblem);
            const taken = db.get('SELECT id FROM users WHERE username = ?', [username]);
            if (taken) fail(409, 'username_taken', 'Username sudah dipakai.');

            const t = now();
            const userId = 'u' + C.randomToken(8);
            const role = RANK[inv.role] ? inv.role : ROLES.SCANNER;
            db.run('INSERT INTO users(id, workspace_id, username, name, pass_hash, role, status, must_change, created_at, created_by) VALUES(?,?,?,?,?,?,?,?,?,?)',
                [userId, ws.id, username, name, C.hashPassword(password), role, 'active', 0, t, inv.created_by]);
            db.run('UPDATE invites SET uses = uses + 1 WHERE code = ?', [code]);
            addToDefaultRooms(ws.id, userId);
            const user = db.get('SELECT * FROM users WHERE id = ?', [userId]);
            const session = createSession(user, body.deviceName, body.platform);
            audit(ws.id, userId, 'member.join', userId, { via: code, role, ip: ip || null });
            broadcast(ws.id, { t: 'members' });
            return {
                token: session.token,
                user: publicUser(user),
                workspace: publicWorkspace(ws),
                rooms: listRooms(user)
            };
        }

        function addToDefaultRooms(wsId, userId) {
            const t = now();
            let group = db.get('SELECT * FROM rooms WHERE workspace_id = ? AND type = ? ORDER BY created_at LIMIT 1', [wsId, 'group']);
            if (!group) {
                const id = 'r' + C.randomToken(8);
                db.run('INSERT INTO rooms(id, workspace_id, type, name, created_at) VALUES(?,?,?,?,?)', [id, wsId, 'group', 'Tim', t]);
                group = { id };
            }
            const member = db.get('SELECT 1 AS x FROM room_members WHERE room_id = ? AND user_id = ?', [group.id, userId]);
            if (!member) db.run('INSERT INTO room_members(room_id, user_id, joined_at) VALUES(?,?,?)', [group.id, userId, t]);
            return group.id;
        }

        /* ---------------- anggota ---------------- */
        function listMembers(s) {
            const online = onlineUserIds(s.user.workspace_id);
            const rows = db.all(
                `SELECT id, username, name, role, status, created_at, last_login
                   FROM users WHERE workspace_id = ? AND deleted_at IS NULL
                  ORDER BY CASE role WHEN 'OWNER' THEN 1 WHEN 'OPERATOR' THEN 2 ELSE 3 END, name`,
                [s.user.workspace_id]);
            return {
                members: rows.map(r => ({
                    id: r.id, username: r.username, name: r.name, role: r.role, status: r.status,
                    createdAt: r.created_at, lastLogin: r.last_login || null,
                    online: !!online[r.id], isMe: r.id === s.user.id
                })),
                me: { id: s.user.id, role: s.user.role }
            };
        }

        function createMember(s, body) {
            requireRole(s, ROLES.OPERATOR);
            const role = str(body.role, 12).toUpperCase() || ROLES.SCANNER;
            if (!RANK[role] || role === ROLES.OWNER) fail(403, 'forbidden', 'Role tidak boleh dibuat lewat menu ini.');
            if (s.user.role !== ROLES.OWNER && RANK[role] > RANK[s.user.role]) {
                fail(403, 'forbidden', 'Hanya Owner yang boleh membuat akun ' + role + '.');
            }
            if (s.user.role === ROLES.OPERATOR && role !== ROLES.SCANNER) {
                fail(403, 'forbidden', 'Operator hanya boleh membuat akun SCANNER.');
            }
            const name = str(body.name, 60);
            const username = str(body.username, 40).toLowerCase();
            if (!name) fail(400, 'invalid', 'Nama wajib diisi.');
            if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail(400, 'invalid', 'Username 3-40 karakter (huruf kecil, angka, . _ -).');
            if (db.get('SELECT id FROM users WHERE username = ?', [username])) fail(409, 'username_taken', 'Username sudah dipakai.');
            const temp = str(body.password, 72) || ('ak-' + C.randomToken(3));
            const problem = C.passwordProblem(temp, username);
            if (problem) fail(400, 'weak_password', problem);
            const id = 'u' + C.randomToken(8);
            const t = now();
            db.run('INSERT INTO users(id, workspace_id, username, name, pass_hash, role, status, must_change, created_at, created_by) VALUES(?,?,?,?,?,?,?,?,?,?)',
                [id, s.user.workspace_id, username, name, C.hashPassword(temp), role, 'active', 1, t, s.user.id]);
            addToDefaultRooms(s.user.workspace_id, id);
            audit(s.user.workspace_id, s.user.id, 'member.create', id, { role, username });
            broadcast(s.user.workspace_id, { t: 'members' });
            const created = db.get('SELECT * FROM users WHERE id = ?', [id]);
            return { member: publicUser(created), tempPassword: body.password ? temp : temp };
        }

        function getMember(s, id) {
            const m = db.get('SELECT * FROM users WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL', [id, s.user.workspace_id]);
            if (!m) fail(404, 'not_found', 'Anggota tidak ditemukan.');
            return m;
        }

        function updateMember(s, id, body) {
            requireRole(s, ROLES.OPERATOR);
            const m = getMember(s, id);
            if (m.role === ROLES.OWNER && s.user.id !== m.id) fail(403, 'forbidden', 'Owner tidak bisa diubah.');
            if (s.user.role !== ROLES.OWNER) {
                if (m.role !== ROLES.SCANNER) fail(403, 'forbidden', 'Operator hanya boleh mengubah akun SCANNER.');
                if (body.role !== undefined) fail(403, 'forbidden', 'Hanya Owner yang boleh mengubah role.');
            }
            const changes = {};
            if (body.name !== undefined) {
                const nm = str(body.name, 60);
                if (!nm) fail(400, 'invalid', 'Nama tidak boleh kosong.');
                db.run('UPDATE users SET name = ? WHERE id = ?', [nm, id]);
                changes.name = nm;
            }
            if (body.role !== undefined) {
                const role = str(body.role, 12).toUpperCase();
                if (!RANK[role]) fail(400, 'invalid_role', 'Role tidak dikenal.');
                if (role === ROLES.OWNER && m.role !== ROLES.OWNER) fail(403, 'forbidden', 'Gunakan menu alihkan kepemilikan.');
                if (m.role === ROLES.OWNER && role !== ROLES.OWNER) fail(403, 'forbidden', 'Owner tidak bisa diturunkan.');
                db.run('UPDATE users SET role = ? WHERE id = ?', [role, id]);
                changes.role = role;
            }
            if (body.status !== undefined) {
                const st = str(body.status, 12) === 'disabled' ? 'disabled' : 'active';
                if (m.role === ROLES.OWNER && st === 'disabled') fail(403, 'forbidden', 'Owner tidak bisa dinonaktifkan.');
                db.run('UPDATE users SET status = ? WHERE id = ?', [st, id]);
                if (st === 'disabled') revokeAllSessions(s.user.workspace_id, id, 'account_disabled');
                changes.status = st;
            }
            audit(s.user.workspace_id, s.user.id, 'member.update', id, changes);
            broadcast(s.user.workspace_id, { t: 'members' });
            return { member: publicUser(db.get('SELECT * FROM users WHERE id = ?', [id])) };
        }

        function revokeAllSessions(wsId, userId, reason) {
            db.run('UPDATE sessions SET revoked = 1 WHERE user_id = ?', [userId]);
            db.run('UPDATE devices SET revoked = 1 WHERE user_id = ?', [userId]);
            audit(wsId, null, 'session.revoke_all', userId, { reason: reason || null });
        }

        function resetMemberPassword(s, id, body) {
            requireRole(s, ROLES.OPERATOR);
            const m = getMember(s, id);
            if (s.user.role !== ROLES.OWNER && m.role !== ROLES.SCANNER) fail(403, 'forbidden', 'Operator hanya boleh mereset akun SCANNER.');
            if (m.role === ROLES.OWNER && s.user.id !== m.id) fail(403, 'forbidden', 'Password Owner hanya bisa diubah Owner sendiri.');
            let temp = str(body.password, 72);
            if (!temp) temp = 'ak-' + C.randomToken(3);
            const problem = C.passwordProblem(temp, m.username);
            if (problem) fail(400, 'weak_password', problem);
            db.run('UPDATE users SET pass_hash = ?, must_change = 1 WHERE id = ?', [C.hashPassword(temp), id]);
            revokeAllSessions(s.user.workspace_id, id, 'password_reset');
            audit(s.user.workspace_id, s.user.id, 'member.reset_password', id, null);
            return { ok: true, tempPassword: temp };
        }

        function deleteMember(s, id) {
            requireRole(s, ROLES.OPERATOR);
            const m = getMember(s, id);
            if (m.role === ROLES.OWNER) fail(403, 'forbidden', 'Owner tidak bisa dihapus.');
            if (m.id === s.user.id) fail(400, 'invalid', 'Tidak bisa menghapus akun sendiri.');
            if (s.user.role !== ROLES.OWNER && m.role !== ROLES.SCANNER) fail(403, 'forbidden', 'Operator hanya boleh menghapus akun SCANNER.');
            const t = now();
            db.run('UPDATE users SET deleted_at = ?, status = ?, workspace_id = NULL, username = ? WHERE id = ?',
                [t, 'deleted', m.username + '#deleted#' + t, id]);
            db.run('DELETE FROM room_members WHERE user_id = ?', [id]);
            revokeAllSessions(s.user.workspace_id, id, 'deleted');
            audit(s.user.workspace_id, s.user.id, 'member.delete', id, { name: m.name, username: m.username });
            broadcast(s.user.workspace_id, { t: 'members' });
            return { ok: true };
        }

        function transferOwnership(s, body) {
            requireRole(s, ROLES.OWNER);
            const target = getMember(s, str(body.userId, 40));
            if (target.id === s.user.id) fail(400, 'invalid', 'Sudah menjadi Owner.');
            db.run('UPDATE users SET role = ? WHERE id = ?', [ROLES.OWNER, target.id]);
            db.run('UPDATE users SET role = ? WHERE id = ?', [ROLES.OPERATOR, s.user.id]);
            db.run('UPDATE workspaces SET owner_id = ? WHERE id = ?', [target.id, s.user.workspace_id]);
            audit(s.user.workspace_id, s.user.id, 'workspace.transfer', target.id, null);
            broadcast(s.user.workspace_id, { t: 'members' });
            return { ok: true };
        }

        /* ---------------- perangkat & sesi ---------------- */
        function listDevices(s) {
            const rows = s.user.role === ROLES.OWNER
                ? db.all(`SELECT d.*, u.name AS user_name, u.role AS user_role FROM devices d
                            LEFT JOIN users u ON u.id = d.user_id
                           WHERE d.workspace_id = ? ORDER BY d.last_seen DESC LIMIT 100`, [s.user.workspace_id])
                : db.all(`SELECT d.*, u.name AS user_name, u.role AS user_role FROM devices d
                            LEFT JOIN users u ON u.id = d.user_id
                           WHERE d.workspace_id = ? AND d.user_id = ? ORDER BY d.last_seen DESC`, [s.user.workspace_id, s.user.id]);
            return {
                devices: rows.map(d => ({
                    id: d.id, name: d.name, platform: d.platform, user: d.user_name, role: d.user_role,
                    createdAt: d.created_at, lastSeen: d.last_seen, revoked: !!d.revoked, current: d.id === s.deviceId
                }))
            };
        }

        function revokeDevice(s, id) {
            const d = db.get('SELECT * FROM devices WHERE id = ? AND workspace_id = ?', [id, s.user.workspace_id]);
            if (!d) fail(404, 'not_found', 'Perangkat tidak ditemukan.');
            if (s.user.role !== ROLES.OWNER && d.user_id !== s.user.id) fail(403, 'forbidden', 'Tidak boleh mencabut perangkat anggota lain.');
            db.run('UPDATE devices SET revoked = 1 WHERE id = ?', [id]);
            db.run('UPDATE sessions SET revoked = 1 WHERE device_id = ?', [id]);
            audit(s.user.workspace_id, s.user.id, 'device.revoke', id, { name: d.name });
            return { ok: true };
        }

        function listSessions(s) {
            const rows = s.user.role === ROLES.OWNER
                ? db.all(`SELECT s.*, u.name AS user_name FROM sessions s LEFT JOIN users u ON u.id = s.user_id
                           WHERE s.workspace_id = ? ORDER BY s.last_seen DESC LIMIT 100`, [s.user.workspace_id])
                : db.all(`SELECT s.*, u.name AS user_name FROM sessions s LEFT JOIN users u ON u.id = s.user_id
                           WHERE s.workspace_id = ? AND s.user_id = ? ORDER BY s.last_seen DESC`, [s.user.workspace_id, s.user.id]);
            return {
                sessions: rows.map(r => ({
                    token: r.token.slice(0, 8) + '…', tokenHash: C.sha256(r.token).slice(0, 6).map(b => b.toString(16).padStart(2, '0')).join(''),
                    user: r.user_name, createdAt: r.created_at, lastSeen: r.last_seen,
                    expiresAt: r.expires_at, revoked: !!r.revoked, current: r.token === s.token
                }))
            };
        }

        function revokeSession(s, tokenHash) {
            const rows = db.all('SELECT * FROM sessions WHERE workspace_id = ?', [s.user.workspace_id]);
            let target = null;
            for (const r of rows) {
                const h = C.sha256(r.token).slice(0, 6).map(b => b.toString(16).padStart(2, '0')).join('');
                if (h === tokenHash) { target = r; break; }
            }
            if (!target) fail(404, 'not_found', 'Sesi tidak ditemukan.');
            if (s.user.role !== ROLES.OWNER && target.user_id !== s.user.id) fail(403, 'forbidden', 'Tidak boleh mencabut sesi anggota lain.');
            db.run('UPDATE sessions SET revoked = 1 WHERE token = ?', [target.token]);
            audit(s.user.workspace_id, s.user.id, 'session.revoke', target.user_id, null);
            return { ok: true };
        }

        /* ---------------- barang ---------------- */
        function getItem(s, id) {
            const it = db.get('SELECT * FROM items WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL', [id, s.user.workspace_id]);
            if (!it) fail(404, 'not_found', 'Barang tidak ditemukan.');
            return it;
        }

        function listItems(s, query) {
            const q = str(query.q, 60);
            const limit = Math.min(200, Math.max(1, int(query.limit, 100)));
            const rows = q
                ? db.all(`SELECT * FROM items WHERE workspace_id = ? AND deleted_at IS NULL
                           AND (barcode LIKE ? OR name LIKE ? OR category LIKE ?)
                           ORDER BY updated_at DESC LIMIT ?`,
                    [s.user.workspace_id, '%' + q + '%', '%' + q + '%', '%' + q + '%', limit])
                : db.all('SELECT * FROM items WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?',
                    [s.user.workspace_id, limit]);
            return { items: rows.map(publicItem) };
        }

        function itemByBarcode(s, code) {
            const it = db.get('SELECT * FROM items WHERE workspace_id = ? AND barcode = ? AND deleted_at IS NULL',
                [s.user.workspace_id, code]);
            return { item: publicItem(it) };
        }

        function createItem(s, body) {
            requireRole(s, ROLES.OPERATOR);
            const barcode = str(body.barcode, 64);
            const name = str(body.name, 100);
            if (!barcode) fail(400, 'invalid', 'Barcode wajib diisi.');
            if (!name) fail(400, 'invalid', 'Nama barang wajib diisi.');
            const dup = db.get('SELECT * FROM items WHERE workspace_id = ? AND barcode = ? AND deleted_at IS NULL',
                [s.user.workspace_id, barcode]);
            if (dup) fail(409, 'duplicate_barcode', 'Barcode sudah terdaftar: ' + dup.name + '.');
            const stock = Math.max(0, int(body.stock, 0));
            const id = 'i' + C.randomToken(8);
            const t = now();
            db.run(`INSERT INTO items(id, workspace_id, barcode, name, category, stock, buy_price, sell_price, photo, created_at, updated_at, created_by)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
                [id, s.user.workspace_id, barcode, name, str(body.category, 40) || null, stock,
                    Math.max(0, int(body.buyPrice, 0)), Math.max(0, int(body.sellPrice, 0)),
                    body.photo ? String(body.photo).slice(0, 400000) : null, t, t, s.user.id]);
            if (stock !== 0) {
                db.run(`INSERT INTO stock_log(id, workspace_id, item_id, delta, before_qty, after_qty, reason, actor_id, at)
                        VALUES(?,?,?,?,?,?,?,?,?)`,
                    ['s' + C.randomToken(8), s.user.workspace_id, id, stock, 0, stock, 'stok awal', s.user.id, t]);
            }
            audit(s.user.workspace_id, s.user.id, 'item.create', id, { barcode, name, stock });
            const item = publicItem(db.get('SELECT * FROM items WHERE id = ?', [id]));
            broadcast(s.user.workspace_id, { t: 'item', action: 'create', item, by: s.user.name });
            return { item };
        }

        function updateItem(s, id, body) {
            requireRole(s, ROLES.OPERATOR);
            const it = getItem(s, id);
            const fields = {};
            if (body.barcode !== undefined) {
                const barcode = str(body.barcode, 64);
                if (!barcode) fail(400, 'invalid', 'Barcode tidak boleh kosong.');
                const dup = db.get('SELECT * FROM items WHERE workspace_id = ? AND barcode = ? AND deleted_at IS NULL AND id <> ?',
                    [s.user.workspace_id, barcode, id]);
                if (dup) fail(409, 'duplicate_barcode', 'Barcode sudah dipakai barang lain.');
                fields.barcode = barcode;
            }
            if (body.name !== undefined) {
                const name = str(body.name, 100);
                if (!name) fail(400, 'invalid', 'Nama tidak boleh kosong.');
                fields.name = name;
            }
            if (body.category !== undefined) fields.category = str(body.category, 40) || null;
            if (body.buyPrice !== undefined) fields.buy_price = Math.max(0, int(body.buyPrice, it.buy_price));
            if (body.sellPrice !== undefined) fields.sell_price = Math.max(0, int(body.sellPrice, it.sell_price));
            if (body.photo !== undefined) fields.photo = body.photo ? String(body.photo).slice(0, 400000) : null;
            const keys = Object.keys(fields);
            if (keys.length) {
                const sql = 'UPDATE items SET ' + keys.map(k => k + ' = ?').join(', ') + ', updated_at = ? WHERE id = ?';
                db.run(sql, keys.map(k => fields[k]).concat([now(), id]));
            }
            audit(s.user.workspace_id, s.user.id, 'item.update', id, fields);
            const item = publicItem(db.get('SELECT * FROM items WHERE id = ?', [id]));
            broadcast(s.user.workspace_id, { t: 'item', action: 'update', item, by: s.user.name });
            return { item };
        }

        function deleteItem(s, id) {
            requireRole(s, ROLES.OPERATOR);
            const it = getItem(s, id);
            db.run('UPDATE items SET deleted_at = ?, updated_at = ? WHERE id = ?', [now(), now(), id]);
            audit(s.user.workspace_id, s.user.id, 'item.delete', id, { barcode: it.barcode, name: it.name });
            broadcast(s.user.workspace_id, { t: 'item', action: 'delete', item: publicItem(it), by: s.user.name });
            return { ok: true };
        }

        function changeStock(s, id, body) {
            requireRole(s, ROLES.OPERATOR);
            const it = getItem(s, id);
            const delta = int(body.delta, 0);
            if (!delta) fail(400, 'invalid', 'Jumlah perubahan stok tidak boleh 0.');
            const after = it.stock + delta;
            if (after < 0) fail(400, 'invalid', 'Stok tidak boleh negatif (stok sekarang ' + it.stock + ').');
            const t = now();
            db.exec('BEGIN IMMEDIATE');
            try {
                db.run('UPDATE items SET stock = ?, updated_at = ? WHERE id = ?', [after, t, id]);
                db.run(`INSERT INTO stock_log(id, workspace_id, item_id, delta, before_qty, after_qty, reason, actor_id, at)
                        VALUES(?,?,?,?,?,?,?,?,?)`,
                    ['s' + C.randomToken(8), s.user.workspace_id, id, delta, it.stock, after, str(body.reason, 60) || 'penyesuaian', s.user.id, t]);
                db.exec('COMMIT');
            } catch (e) {
                db.exec('ROLLBACK');
                throw e;
            }
            audit(s.user.workspace_id, s.user.id, 'item.stock', id, { delta, before: it.stock, after });
            const item = publicItem(db.get('SELECT * FROM items WHERE id = ?', [id]));
            broadcast(s.user.workspace_id, { t: 'stock', item, delta, before: it.stock, after, by: s.user.name, at: t });
            return { item };
        }

        function stockLog(s, query) {
            requireRole(s, ROLES.OPERATOR);
            const itemId = str(query.itemId, 40);
            const rows = itemId
                ? db.all(`SELECT l.*, i.name AS item_name, u.name AS actor_name FROM stock_log l
                            LEFT JOIN items i ON i.id = l.item_id LEFT JOIN users u ON u.id = l.actor_id
                           WHERE l.workspace_id = ? AND l.item_id = ? ORDER BY l.at DESC LIMIT 200`,
                    [s.user.workspace_id, itemId])
                : db.all(`SELECT l.*, i.name AS item_name, u.name AS actor_name FROM stock_log l
                            LEFT JOIN items i ON i.id = l.item_id LEFT JOIN users u ON u.id = l.actor_id
                           WHERE l.workspace_id = ? ORDER BY l.at DESC LIMIT 200`, [s.user.workspace_id]);
            return {
                log: rows.map(r => ({
                    id: r.id, itemId: r.item_id, itemName: r.item_name, delta: r.delta,
                    before: r.before_qty, after: r.after_qty, reason: r.reason,
                    actor: r.actor_name || 'Sistem', at: r.at
                }))
            };
        }

        /* ---------------- scan ---------------- */
        function scanRow(s, id) {
            return db.get(`SELECT sc.*, i.name AS item_name, i.stock AS item_stock, i.buy_price AS item_buy,
                                  i.sell_price AS item_sell, i.category AS item_category
                             FROM scans sc LEFT JOIN items i ON i.id = sc.item_id
                            WHERE sc.id = ? AND sc.workspace_id = ?`, [id, s.user.workspace_id]);
        }

        function insertScan(s, body) {
            const barcode = str(body.barcode, 64);
            if (!barcode) fail(400, 'invalid', 'Barcode kosong.');
            const clientId = str(body.clientId, 64) || null;
            if (clientId) {
                const existing = db.get('SELECT * FROM scans WHERE workspace_id = ? AND client_id = ?',
                    [s.user.workspace_id, clientId]);
                if (existing) return { scan: publicScan(scanRow(s, existing.id)), duplicate: true };
            }
            const t = now();
            const item = db.get('SELECT * FROM items WHERE workspace_id = ? AND barcode = ? AND deleted_at IS NULL',
                [s.user.workspace_id, barcode]);
            const id = 'x' + C.randomToken(8);
            // Isian form Scanner (nama & stok wajib diisi di aplikasi; server tetap memvalidasi).
            const scanName = str(body.name, 100);
            const stockRaw = body.stock === undefined || body.stock === null || body.stock === '' ? null : int(body.stock, -1);
            if (scanName && scanName.length < 2) fail(400, 'invalid', 'Nama barang minimal 2 karakter.');
            if (stockRaw !== null && (stockRaw < 0 || stockRaw > 1000000)) fail(400, 'invalid', 'Jumlah stok tidak masuk akal.');
            // Form Scanner mengirim nama + stok sekaligus: jangan sampai salah satunya hilang.
            if ((scanName || stockRaw !== null) && !scanName) fail(400, 'invalid', 'Nama barang wajib diisi.');
            if ((scanName || stockRaw !== null) && stockRaw === null) fail(400, 'invalid', 'Jumlah stok wajib diisi.');
            db.run(`INSERT INTO scans(id, workspace_id, barcode, scanner_id, scanner_name, at, status, item_id, note,
                                        client_id, scan_name, stock_qty, category)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                [id, s.user.workspace_id, barcode, s.user.id, s.user.name, t, 'new',
                    item ? item.id : null, str(body.note, 200) || null, clientId,
                    scanName || null, stockRaw, str(body.category, 40) || null]);
            const scan = publicScan(scanRow(s, id));
            broadcast(s.user.workspace_id, { t: 'scan', scan });
            return { scan, duplicate: false };
        }

        function createScan(s, body) {
            if (s.user.role === ROLES.SCANNER || s.user.role === ROLES.OPERATOR || s.user.role === ROLES.OWNER) {
                return insertScan(s, body);
            }
            fail(403, 'forbidden', 'Akses ditolak.');
        }

        function createScanBatch(s, body) {
            const list = Array.isArray(body.items) ? body.items.slice(0, MAX_SCAN_BATCH) : [];
            if (!list.length) fail(400, 'invalid', 'Tidak ada kode untuk dikirim.');
            const results = [];
            for (const row of list) {
                try {
                    const r = insertScan(s, {
                        barcode: row.barcode, note: row.note,
                        name: row.name, stock: row.stock, category: row.category,
                        clientId: row.clientId || ('q-' + C.randomToken(6))
                    });
                    results.push({ clientId: row.clientId || null, ok: true, scan: r.scan, duplicate: r.duplicate });
                } catch (e) {
                    results.push({ clientId: row.clientId || null, ok: false, error: e.message, code: e.code });
                }
            }
            return { results };
        }

        function listScans(s, query) {
            const limit = Math.min(200, Math.max(1, int(query.limit, 80)));
            const mine = s.user.role === ROLES.SCANNER;
            const status = str(query.status, 20);
            let sql = `SELECT sc.*, i.name AS item_name, i.stock AS item_stock, i.buy_price AS item_buy,
                              i.sell_price AS item_sell, i.category AS item_category
                         FROM scans sc LEFT JOIN items i ON i.id = sc.item_id
                        WHERE sc.workspace_id = ?`;
            const params = [s.user.workspace_id];
            if (mine) { sql += ' AND sc.scanner_id = ?'; params.push(s.user.id); }
            if (status) { sql += ' AND sc.status = ?'; params.push(status); }
            sql += ' ORDER BY sc.at DESC LIMIT ?';
            params.push(limit);
            const rows = db.all(sql, params);
            const newCount = db.get('SELECT COUNT(*) AS n FROM scans WHERE workspace_id = ? AND status = ?',
                [s.user.workspace_id, 'new']);
            return { scans: rows.map(publicScan), newCount: newCount.n };
        }

        function setScanStatus(s, id, body) {
            requireRole(s, ROLES.OPERATOR);
            const sc = db.get('SELECT * FROM scans WHERE id = ? AND workspace_id = ?', [id, s.user.workspace_id]);
            if (!sc) fail(404, 'not_found', 'Data scan tidak ditemukan.');
            const status = str(body.status, 20) || 'received';
            if (['new', 'received', 'registered', 'ignored', 'rejected'].indexOf(status) < 0) fail(400, 'invalid', 'Status tidak dikenal.');
            const reason = status === 'rejected' ? (str(body.reason, 200) || 'Tidak sesuai') : null;
            db.run('UPDATE scans SET status = ?, reject_reason = ? WHERE id = ?', [status, reason, id]);
            audit(s.user.workspace_id, s.user.id, 'scan.status', id, { status, barcode: sc.barcode });
            const scan = publicScan(scanRow(s, id));
            broadcast(s.user.workspace_id, { t: 'scan.status', scan, by: s.user.name });
            return { scan };
        }

        /** Operator menyetujui scan: buat barang baru ATAU sesuaikan stok barang lama. */
        function approveScan(s, id, body) {
            requireRole(s, ROLES.OPERATOR);
            const sc = db.get('SELECT * FROM scans WHERE id = ? AND workspace_id = ?', [id, s.user.workspace_id]);
            if (!sc) fail(404, 'not_found', 'Data scan tidak ditemukan.');
            if (sc.status === 'rejected') fail(409, 'invalid', 'Scan ini sudah ditolak.');
            const barcode = str(body.barcode, 64) || sc.barcode;
            if (!barcode) fail(400, 'invalid', 'Barcode wajib diisi.');
            if (body.name !== undefined && !str(body.name, 100)) fail(400, 'invalid', 'Nama barang wajib diisi.');
            const name = str(body.name, 100) || str(sc.scan_name, 100);
            const stock = body.stock === undefined || body.stock === null
                ? (sc.stock_qty === null || sc.stock_qty === undefined ? 0 : sc.stock_qty)
                : Math.max(0, int(body.stock, 0));
            const category = body.category !== undefined ? (str(body.category, 40) || null) : (sc.category || null);
            const buyPrice = Math.max(0, int(body.buyPrice, 0));
            const sellPrice = Math.max(0, int(body.sellPrice, 0));
            if (!name) fail(400, 'invalid', 'Nama barang wajib diisi.');
            const t = now();
            const existing = db.get('SELECT * FROM items WHERE workspace_id = ? AND barcode = ? AND deleted_at IS NULL',
                [s.user.workspace_id, barcode]);
            let itemId;
            db.exec('BEGIN IMMEDIATE');
            try {
                if (!existing) {
                    itemId = 'i' + C.randomToken(8);
                    db.run(`INSERT INTO items(id, workspace_id, barcode, name, category, stock, buy_price, sell_price,
                                                photo, created_at, updated_at, created_by)
                            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
                        [itemId, s.user.workspace_id, barcode, name, category, stock, buyPrice, sellPrice,
                            null, t, t, s.user.id]);
                    if (stock !== 0) {
                        db.run(`INSERT INTO stock_log(id, workspace_id, item_id, delta, before_qty, after_qty, reason, actor_id, at)
                                VALUES(?,?,?,?,?,?,?,?,?)`,
                            ['s' + C.randomToken(8), s.user.workspace_id, itemId, stock, 0, stock,
                                'stok awal dari scan ' + (sc.scanner_name || 'Scanner'), s.user.id, t]);
                    }
                } else {
                    itemId = existing.id;
                    // Stok LAMA tidak pernah ditimpa diam-diam: operator menentukan penyesuaian (delta).
                    const delta = Math.max(-1000000, Math.min(1000000, int(body.stockAdjust, 0)));
                    const after = existing.stock + delta;
                    if (after < 0) fail(400, 'invalid', 'Stok tidak boleh negatif (stok sekarang ' + existing.stock + ').');
                    db.run(`UPDATE items SET name = ?, category = ?, buy_price = ?, sell_price = ?, stock = ?, updated_at = ?
                             WHERE id = ?`,
                        [name, category, buyPrice || existing.buy_price, sellPrice || existing.sell_price, after, t, itemId]);
                    if (delta !== 0) {
                        db.run(`INSERT INTO stock_log(id, workspace_id, item_id, delta, before_qty, after_qty, reason, actor_id, at)
                                VALUES(?,?,?,?,?,?,?,?,?)`,
                            ['s' + C.randomToken(8), s.user.workspace_id, itemId, delta, existing.stock, after,
                                'penyesuaian dari scan ' + (sc.scanner_name || 'Scanner'), s.user.id, t]);
                    }
                }
                db.run(`UPDATE scans SET status = 'registered', item_id = ?, scan_name = ?, stock_qty = ?, category = ?,
                                            approved_by = ?, approved_at = ?, reject_reason = NULL WHERE id = ?`,
                    [itemId, name, stock, category, s.user.id, t, id]);
                db.exec('COMMIT');
            } catch (e) {
                db.exec('ROLLBACK');
                throw e;
            }
            audit(s.user.workspace_id, s.user.id, 'scan.approve', id, { barcode, name, stock, existing: !!existing });
            const item = publicItem(db.get('SELECT * FROM items WHERE id = ?', [itemId]));
            const scan = publicScan(scanRow(s, id));
            broadcast(s.user.workspace_id, { t: 'item', action: existing ? 'update' : 'create', item, by: s.user.name });
            broadcast(s.user.workspace_id, { t: 'scan.status', scan, by: s.user.name });
            return { scan, item };
        }

        /** Operator menolak scan disertai alasan (tampil di HP Scanner). */
        function rejectScan(s, id, body) {
            requireRole(s, ROLES.OPERATOR);
            const sc = db.get('SELECT * FROM scans WHERE id = ? AND workspace_id = ?', [id, s.user.workspace_id]);
            if (!sc) fail(404, 'not_found', 'Data scan tidak ditemukan.');
            if (sc.status === 'registered') fail(409, 'invalid', 'Scan ini sudah tersimpan sebagai barang.');
            const reason = str(body.reason, 200) || 'Tidak sesuai';
            db.run(`UPDATE scans SET status = 'rejected', reject_reason = ?, approved_by = ?, approved_at = ? WHERE id = ?`,
                [reason, s.user.id, now(), id]);
            audit(s.user.workspace_id, s.user.id, 'scan.reject', id, { reason, barcode: sc.barcode });
            const scan = publicScan(scanRow(s, id));
            broadcast(s.user.workspace_id, { t: 'scan.status', scan, by: s.user.name });
            return { scan };
        }

        /* ---------------- chat ---------------- */
        function listRooms(user) {
            const rows = db.all(`SELECT r.* FROM rooms r JOIN room_members m ON m.room_id = r.id
                                  WHERE r.workspace_id = ? AND m.user_id = ? ORDER BY r.created_at`, [user.workspace_id, user.id]);
            return rows.map(r => roomView(user, r));
        }

        function roomView(user, room) {
            const last = db.get('SELECT * FROM messages WHERE room_id = ? ORDER BY at DESC LIMIT 1', [room.id]);
            const unread = db.get(`SELECT COUNT(*) AS n FROM messages msg
                                    WHERE msg.room_id = ? AND msg.sender_id <> ?
                                      AND NOT EXISTS (SELECT 1 FROM message_reads r WHERE r.message_id = msg.id AND r.user_id = ?)`,
                [room.id, user.id, user.id]);
            let name = room.name;
            if (room.type === 'dm') {
                const other = db.get(`SELECT u.name FROM room_members m JOIN users u ON u.id = m.user_id
                                       WHERE m.room_id = ? AND m.user_id <> ? LIMIT 1`, [room.id, user.id]);
                name = other ? other.name : 'Chat pribadi';
            }
            return {
                id: room.id, type: room.type, name: name || 'Obrolan',
                createdAt: room.created_at, unread: unread.n,
                last: last ? { body: last.kind === 'barcode' ? 'Barcode ' + last.barcode : last.body, at: last.at, senderId: last.sender_id } : null
            };
        }

        function createDm(s, body) {
            const otherId = str(body.userId, 40);
            if (!otherId || otherId === s.user.id) fail(400, 'invalid', 'Pilih anggota lain.');
            const other = db.get('SELECT * FROM users WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL',
                [otherId, s.user.workspace_id]);
            if (!other) fail(404, 'not_found', 'Anggota tidak ditemukan.');
            const existing = db.get(`SELECT r.* FROM rooms r
                                      JOIN room_members a ON a.room_id = r.id AND a.user_id = ?
                                      JOIN room_members b ON b.room_id = r.id AND b.user_id = ?
                                     WHERE r.workspace_id = ? AND r.type = 'dm' LIMIT 1`,
                [s.user.id, otherId, s.user.workspace_id]);
            if (existing) return { room: roomView(s.user, existing) };
            const id = 'r' + C.randomToken(8);
            const t = now();
            db.run('INSERT INTO rooms(id, workspace_id, type, name, created_at) VALUES(?,?,?,?,?)',
                [id, s.user.workspace_id, 'dm', null, t]);
            db.run('INSERT INTO room_members(room_id, user_id, joined_at) VALUES(?,?,?)', [id, s.user.id, t]);
            db.run('INSERT INTO room_members(room_id, user_id, joined_at) VALUES(?,?,?)', [id, otherId, t]);
            audit(s.user.workspace_id, s.user.id, 'chat.dm_create', id, { with: otherId });
            broadcastToUser(s.user.workspace_id, otherId, { t: 'rooms' });
            return { room: roomView(s.user, db.get('SELECT * FROM rooms WHERE id = ?', [id])) };
        }

        function createGroup(s, body) {
            requireRole(s, ROLES.OPERATOR);
            const name = str(body.name, 60);
            if (!name) fail(400, 'invalid', 'Nama grup wajib diisi.');
            const id = 'r' + C.randomToken(8);
            const t = now();
            db.run('INSERT INTO rooms(id, workspace_id, type, name, created_at) VALUES(?,?,?,?,?)',
                [id, s.user.workspace_id, 'group', name, t]);
            const ids = Array.isArray(body.members) ? body.members.slice(0, 200) : [];
            const unique = {};
            unique[s.user.id] = 1;
            for (const uid of ids) {
                const m = db.get('SELECT id FROM users WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL',
                    [String(uid), s.user.workspace_id]);
                if (m) unique[m.id] = 1;
            }
            for (const uid of Object.keys(unique)) {
                db.run('INSERT INTO room_members(room_id, user_id, joined_at) VALUES(?,?,?)', [id, uid, t]);
            }
            audit(s.user.workspace_id, s.user.id, 'chat.group_create', id, { name, members: Object.keys(unique).length });
            broadcast(s.user.workspace_id, { t: 'rooms' });
            return { room: roomView(s.user, db.get('SELECT * FROM rooms WHERE id = ?', [id])) };
        }

        function messagemembership(s, roomId) {
            const room = db.get('SELECT * FROM rooms WHERE id = ? AND workspace_id = ?', [roomId, s.user.workspace_id]);
            if (!room) fail(404, 'not_found', 'Ruang chat tidak ditemukan.');
            const m = db.get('SELECT 1 AS x FROM room_members WHERE room_id = ? AND user_id = ?', [roomId, s.user.id]);
            if (!m) fail(403, 'forbidden', 'Anda bukan anggota ruang chat ini.');
            return room;
        }

        function listMessages(s, roomId, query) {
            messagemembership(s, roomId);
            const limit = Math.min(200, Math.max(1, int(query.limit, 80)));
            const before = int(query.before, 0);
            const rows = before
                ? db.all(`SELECT * FROM messages WHERE room_id = ? AND at < ? ORDER BY at DESC LIMIT ?`, [roomId, before, limit])
                : db.all(`SELECT * FROM messages WHERE room_id = ? ORDER BY at DESC LIMIT ?`, [roomId, limit]);
            const msgs = rows.reverse().map(m => messageView(s, m));
            const members = db.all(`SELECT u.id, u.name, u.role FROM room_members m JOIN users u ON u.id = m.user_id
                                      WHERE m.room_id = ? AND u.deleted_at IS NULL`, [roomId]);
            return {
                messages: msgs,
                members: members.map(m => ({ id: m.id, name: m.name, role: m.role }))
            };
        }

        function messageView(s, m) {
            const reads = db.all('SELECT user_id FROM message_reads WHERE message_id = ?', [m.id]).map(r => r.user_id);
            const sender = db.get('SELECT name, role FROM users WHERE id = ?', [m.sender_id]);
            return {
                id: m.id, roomId: m.room_id, senderId: m.sender_id,
                senderName: sender ? sender.name : 'Sistem', senderRole: sender ? sender.role : null,
                kind: m.kind, body: m.body, barcode: m.barcode, at: m.at, readBy: reads
            };
        }

        function sendMessage(s, body) {
            const roomId = str(body.roomId, 40);
            messagemembership(s, roomId);
            const barcode = str(body.barcode, 64);
            const text = str(body.body, 2000);
            const kind = barcode ? 'barcode' : 'text';
            if (!barcode && !text) fail(400, 'invalid', 'Pesan kosong.');
            if (barcode) {
                const item = db.get('SELECT id FROM items WHERE workspace_id = ? AND barcode = ? AND deleted_at IS NULL',
                    [s.user.workspace_id, barcode]);
                if (!item) {
                    // kartu barcode tetap boleh dikirim walau barang belum terdaftar
                }
            }
            const id = 'm' + C.randomToken(8);
            const t = now();
            db.run('INSERT INTO messages(id, workspace_id, room_id, sender_id, kind, body, barcode, at) VALUES(?,?,?,?,?,?,?,?)',
                [id, s.user.workspace_id, roomId, s.user.id, kind, text || null, barcode || null, t]);
            const msg = messageView(s, db.get('SELECT * FROM messages WHERE id = ?', [id]));
            const members = db.all('SELECT user_id FROM room_members WHERE room_id = ?', [roomId]);
            const online = onlineUserIds(s.user.workspace_id);
            for (const m of members) {
                broadcastToUser(s.user.workspace_id, m.user_id, { t: 'message', message: msg, roomId, members: members.length });
                if (m.user_id !== s.user.id && !online[m.user_id]) {
                    broadcastToUser(s.user.workspace_id, m.user_id, { t: 'notify', title: s.user.name, body: kind === 'barcode' ? 'Mengirim barcode' : text.slice(0, 80), roomId });
                }
            }
            return { message: msg };
        }

        function markRead(s, body) {
            const roomId = str(body.roomId, 40);
            messagemembership(s, roomId);
            const upTo = int(body.upTo, now());
            const rows = db.all(`SELECT id FROM messages WHERE room_id = ? AND at <= ? AND sender_id <> ?`, [roomId, upTo, s.user.id]);
            const t = now();
            let n = 0;
            for (const r of rows) {
                const exists = db.get('SELECT 1 AS x FROM message_reads WHERE message_id = ? AND user_id = ?', [r.id, s.user.id]);
                if (!exists) n++;
                db.run('INSERT OR IGNORE INTO message_reads(message_id, user_id, at) VALUES(?,?,?)', [r.id, s.user.id, t]);
            }
            if (n) {
                const members = db.all('SELECT user_id FROM room_members WHERE room_id = ?', [roomId]);
                for (const m of members) {
                    if (m.user_id === s.user.id) continue;
                    broadcastToUser(s.user.workspace_id, m.user_id, {
                        t: 'read', roomId, userId: s.user.id, name: s.user.name, upTo
                    });
                }
            }
            return { ok: true, count: n };
        }

        /* ---------------- PIN ruang ---------------- */
        function rotatePin(s) {
            requireRole(s, ROLES.OWNER);
            const pin = String(C.randomInt(1000000)).padStart(6, '0');
            const ws = workspaceOf(s.user.workspace_id);
            db.run('UPDATE workspaces SET pin_hash = ? WHERE id = ?', [C.hashPassword(pin), ws.id]);
            audit(ws.id, s.user.id, 'workspace.pin_rotate', ws.id, null);
            broadcast(ws.id, { t: 'reload' });
            return { room: ws.room_code, pin };
        }

        /* ---------------- aktivitas, cadangan ---------------- */
        function listActivity(s, query) {
            requireRole(s, ROLES.OPERATOR);
            const limit = Math.min(200, Math.max(1, int(query.limit, 60)));
            const rows = db.all(`SELECT a.*, u.name AS actor_name FROM audit a LEFT JOIN users u ON u.id = a.actor_id
                                  WHERE a.workspace_id = ? ORDER BY a.at DESC LIMIT ?`, [s.user.workspace_id, limit]);
            return {
                activity: rows.map(r => ({
                    id: r.id, action: r.action, actor: r.actor_name || 'Sistem', target: r.target,
                    detail: r.detail ? safeJson(r.detail) : null, at: r.at
                }))
            };
        }

        function safeJson(txt) {
            try { return JSON.parse(txt); } catch (e) { return txt; }
        }

        const BACKUP_TABLES = ['workspaces', 'users', 'devices', 'sessions', 'invites', 'items',
            'stock_log', 'scans', 'rooms', 'room_members', 'messages', 'message_reads', 'audit'];

        function backup(s) {
            requireRole(s, ROLES.OWNER);
            const data = {};
            for (const t of BACKUP_TABLES) {
                if (t === 'workspaces') data[t] = db.all('SELECT * FROM workspaces WHERE id = ?', [s.user.workspace_id]);
                else if (t === 'room_members' || t === 'message_reads') continue; // tanpa kolom workspace_id
                else data[t] = db.all('SELECT * FROM ' + t + ' WHERE workspace_id = ?', [s.user.workspace_id]);
            }
            // room_members & message_reads tidak punya workspace_id
            data.room_members = db.all(`SELECT rm.* FROM room_members rm JOIN rooms r ON r.id = rm.room_id WHERE r.workspace_id = ?`, [s.user.workspace_id]);
            data.message_reads = db.all(`SELECT mr.* FROM message_reads mr JOIN messages m ON m.id = mr.message_id WHERE m.workspace_id = ?`, [s.user.workspace_id]);
            audit(s.user.workspace_id, s.user.id, 'backup.export', null, null);
            return { backup: { app: 'AmanahKu', version: 2, exportedAt: now(), tables: data } };
        }

        function restore(s, body) {
            requireRole(s, ROLES.OWNER);
            const dump = body && body.backup;
            if (!dump || !dump.tables || typeof dump.tables !== 'object') fail(400, 'invalid', 'Berkas cadangan tidak valid.');
            const t = dump.tables;
            if (!Array.isArray(t.users) || !Array.isArray(t.items)) fail(400, 'invalid', 'Berkas cadangan tidak lengkap.');
            const wsId = s.user.workspace_id;
            const inserts = [];
            db.exec('BEGIN IMMEDIATE');
            try {
                for (const table of BACKUP_TABLES) {
                    if (!Array.isArray(t[table])) continue;
                    if (table === 'users' || table === 'workspaces') continue;
                    if (table === 'room_members' || table === 'message_reads') continue; // tanpa workspace_id
                    db.run('DELETE FROM ' + table + ' WHERE workspace_id = ?', [wsId]);
                }
                db.run('DELETE FROM message_reads WHERE message_id NOT IN (SELECT id FROM messages)');
                db.run('DELETE FROM room_members WHERE room_id NOT IN (SELECT id FROM rooms WHERE workspace_id = ?)', [wsId]);
                for (const table of ['devices', 'sessions', 'invites', 'items', 'stock_log', 'scans', 'rooms', 'messages', 'audit']) {
                    if (!Array.isArray(t[table])) continue;
                    for (const row of t[table]) {
                        if (!row || row.workspace_id !== wsId) continue;
                        inserts.push([table, row]);
                    }
                }
                for (const [table, row] of inserts) {
                    const cols = Object.keys(row);
                    db.run('INSERT OR REPLACE INTO ' + table + '(' + cols.join(',') + ') VALUES(' + cols.map(() => '?').join(',') + ')',
                        cols.map(c => row[c]));
                }
                if (Array.isArray(t.room_members)) {
                    for (const rm of t.room_members) {
                        const room = db.get('SELECT 1 AS x FROM rooms WHERE id = ? AND workspace_id = ?', [rm.room_id, wsId]);
                        if (room) db.run('INSERT OR IGNORE INTO room_members(room_id, user_id, joined_at) VALUES(?,?,?)',
                            [rm.room_id, rm.user_id, rm.joined_at]);
                    }
                }
                if (Array.isArray(t.message_reads)) {
                    for (const mr of t.message_reads) {
                        if (db.get('SELECT 1 AS x FROM messages WHERE id = ?', [mr.message_id])) {
                            db.run('INSERT OR IGNORE INTO message_reads(message_id, user_id, at) VALUES(?,?,?)',
                                [mr.message_id, mr.user_id, mr.at]);
                        }
                    }
                }
                db.exec('COMMIT');
            } catch (e) {
                db.exec('ROLLBACK');
                throw new ApiError(400, 'restore_failed', 'Gagal memulihkan cadangan: ' + e.message);
            }
            audit(wsId, s.user.id, 'backup.restore', null, { tables: inserts.length });
            broadcast(wsId, { t: 'reload' });
            return { ok: true, restored: inserts.length };
        }

        function health() {
            return { ok: true, app: 'AmanahKu', version: 2, time: now(), users: db.get('SELECT COUNT(*) AS n FROM users').n };
        }

        /* ---------------- router HTTP ---------------- */
        const routes = [];
        function route(method, pattern, handler, opts) {
            routes.push({ method, pattern, handler, opts: opts || {} });
        }

        function matchRoute(method, path) {
            for (const r of routes) {
                if (r.method !== method) continue;
                const m = r.pattern.exec(path);
                if (m) return { route: r, params: m.slice(1).map(decodeURIComponent) };
            }
            return null;
        }

        function handle(req) {
            const method = String(req.method || 'GET').toUpperCase();
            const path = String(req.path || '/').replace(/\/+$/, '') || '/';
            const query = req.query || {};
            const body = req.body || {};
            const hit = matchRoute(method, path);
            if (!hit) return { status: 404, json: { error: 'not_found', message: 'Endpoint tidak ditemukan.' } };
            try {
                const s = hit.route.opts.public ? null : requireAuth({ token: req.token });
                const result = hit.route.handler({ s, body, query, params: hit.params, ip: req.ip, token: req.token });
                return { status: 200, json: result === undefined ? { ok: true } : result };
            } catch (e) {
                if (e instanceof ApiError) {
                    return { status: e.status, json: { error: e.code, message: e.message } };
                }
                onLog('error', 'core: ' + (e && e.stack ? e.stack : e));
                return { status: 500, json: { error: 'server_error', message: 'Terjadi kesalahan di server.' } };
            }
        }

        // publik
        route('GET', /^\/api\/health$/, () => health(), { public: true });
        route('GET', /^\/api\/status$/, () => status(), { public: true });
        route('POST', /^\/api\/setup$/, ctx => bootstrap(ctx.body, ctx.ip), { public: true });
        route('POST', /^\/api\/auth\/login$/, ctx => login(ctx.body, ctx.ip), { public: true });
        route('POST', /^\/api\/pair\/preview$/, ctx => pairPreview(ctx.body), { public: true });
        route('POST', /^\/api\/pair\/join$/, ctx => join(ctx.body, ctx.ip), { public: true });

        // sesi
        route('GET', /^\/api\/me$/, ctx => ({
            user: publicUser(ctx.s.user),
            workspace: publicWorkspace(workspaceOf(ctx.s.user.workspace_id)),
            rooms: listRooms(ctx.s.user),
            online: onlineList(ctx.s.user.workspace_id)
        }));
        route('POST', /^\/api\/auth\/logout$/, ctx => logout(ctx.s));
        route('POST', /^\/api\/auth\/password$/, ctx => changePassword(ctx.s, ctx.body));

        // anggota
        route('GET', /^\/api\/members$/, ctx => listMembers(ctx.s));
        route('POST', /^\/api\/members$/, ctx => createMember(ctx.s, ctx.body));
        route('PATCH', /^\/api\/members\/([^/]+)$/, ctx => updateMember(ctx.s, ctx.params[0], ctx.body));
        route('POST', /^\/api\/members\/([^/]+)\/reset$/, ctx => resetMemberPassword(ctx.s, ctx.params[0], ctx.body));
        route('DELETE', /^\/api\/members\/([^/]+)$/, ctx => deleteMember(ctx.s, ctx.params[0]));
        route('POST', /^\/api\/workspace\/transfer$/, ctx => transferOwnership(ctx.s, ctx.body));
        route('POST', /^\/api\/workspace\/pin$/, ctx => rotatePin(ctx.s));

        // undangan
        route('GET', /^\/api\/invites$/, ctx => listInvites(ctx.s));
        route('POST', /^\/api\/invites$/, ctx => createInvite(ctx.s, ctx.body));
        route('DELETE', /^\/api\/invites\/([^/]+)$/, ctx => revokeInvite(ctx.s, ctx.params[0]));

        // perangkat & sesi
        route('GET', /^\/api\/devices$/, ctx => listDevices(ctx.s));
        route('POST', /^\/api\/devices\/([^/]+)\/revoke$/, ctx => revokeDevice(ctx.s, ctx.params[0]));
        route('GET', /^\/api\/sessions$/, ctx => listSessions(ctx.s));
        route('POST', /^\/api\/sessions\/([^/]+)\/revoke$/, ctx => revokeSession(ctx.s, ctx.params[0]));

        // barang
        route('GET', /^\/api\/items$/, ctx => listItems(ctx.s, ctx.query));
        route('POST', /^\/api\/items$/, ctx => createItem(ctx.s, ctx.body));
        route('GET', /^\/api\/items\/barcode\/([^/]+)$/, ctx => itemByBarcode(ctx.s, ctx.params[0]));
        route('PATCH', /^\/api\/items\/([^/]+)$/, ctx => updateItem(ctx.s, ctx.params[0], ctx.body));
        route('DELETE', /^\/api\/items\/([^/]+)$/, ctx => deleteItem(ctx.s, ctx.params[0]));
        route('POST', /^\/api\/items\/([^/]+)\/stock$/, ctx => changeStock(ctx.s, ctx.params[0], ctx.body));
        route('GET', /^\/api\/stock-log$/, ctx => stockLog(ctx.s, ctx.query));

        // scan
        route('GET', /^\/api\/scans$/, ctx => listScans(ctx.s, ctx.query));
        route('POST', /^\/api\/scans$/, ctx => createScan(ctx.s, ctx.body));
        route('POST', /^\/api\/scans\/batch$/, ctx => createScanBatch(ctx.s, ctx.body));
        route('POST', /^\/api\/scans\/([^/]+)\/status$/, ctx => setScanStatus(ctx.s, ctx.params[0], ctx.body));
        route('POST', /^\/api\/scans\/([^/]+)\/approve$/, ctx => approveScan(ctx.s, ctx.params[0], ctx.body));
        route('POST', /^\/api\/scans\/([^/]+)\/reject$/, ctx => rejectScan(ctx.s, ctx.params[0], ctx.body));

        // chat
        route('GET', /^\/api\/chat\/rooms$/, ctx => ({ rooms: listRooms(ctx.s.user) }));
        route('POST', /^\/api\/chat\/rooms$/, ctx => createGroup(ctx.s, ctx.body));
        route('POST', /^\/api\/chat\/dm$/, ctx => createDm(ctx.s, ctx.body));
        route('GET', /^\/api\/chat\/rooms\/([^/]+)\/messages$/, ctx => listMessages(ctx.s, ctx.params[0], ctx.query));
        route('POST', /^\/api\/chat\/messages$/, ctx => sendMessage(ctx.s, ctx.body));
        route('POST', /^\/api\/chat\/read$/, ctx => markRead(ctx.s, ctx.body));

        // aktivitas & cadangan
        route('GET', /^\/api\/activity$/, ctx => listActivity(ctx.s, ctx.query));
        route('GET', /^\/api\/backup$/, ctx => backup(ctx.s));
        route('POST', /^\/api\/restore$/, ctx => restore(ctx.s, ctx.body));

        migrate();

        return {
            handle, realtimeConnect, status, health,
            // untuk pengujian & pemeriksaan
            _db: db,
            _online: onlineList,
            close() { hub.clients.clear(); }
        };
    }

    return { createCore, ApiError, SCHEMA, ROLES, RANK, SESSION_TTL, BACKUP_TABLES: [] };
});
