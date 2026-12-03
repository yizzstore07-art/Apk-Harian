#!/usr/bin/env node
/*
 * AmanahKu — server lokal (Node.js) untuk mode LAN.
 *
 *   node server/ak-server.js --setup syarif:Rahasia123:Syarif \
 *        --port 8787 --db data/amanahku.db --www
 *
 * Tanpa VPS, tanpa internet: HP/PC yang menjalankan perintah ini menjadi server.
 * Semua HP lain (Scanner) membuka alamat LAN yang dicetak di terminal.
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { WebSocketServer } = require('ws');

const AKCrypto = require('../shared/ak-crypto.js');
const { createCore } = require('../shared/ak-core.js');

const ROOT = path.resolve(__dirname, '..');

/* Aplikasi web (www/) otomatis disajikan supaya browser PC/laptop bisa membuka
 * http://IP-HP:8787 tanpa memasang apa pun. */
function defaultWww() {
    const dir = path.join(ROOT, 'www');
    try { return fs.existsSync(path.join(dir, 'index.html')) ? dir : null; } catch (e) { return null; }
}

/* ---------------- argumen ---------------- */
function parseArgs(argv) {
    const out = { port: 8787, host: '0.0.0.0', db: path.join(ROOT, 'data', 'amanahku.db'), www: defaultWww() };
    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--port') out.port = parseInt(argv[++i], 10) || 8787;
        else if (a === '--host') out.host = argv[++i];
        else if (a === '--db') out.db = path.resolve(argv[++i]);
        else if (a === '--www') out.www = path.resolve(ROOT, 'www');
        else if (a === '--no-www') out.www = null;
        else if (a === '--setup') out.setup = argv[++i];
        else if (a === '--new-pin') out.newPin = true;
        else if (a === '--status') out.showStatus = true;
        else if (a === '--help' || a === '-h') out.help = true;
    }
    return out;
}

function usage() {
    console.log(`AmanahKu — server lokal

  node server/ak-server.js [opsi]

  --port <8787>        port HTTP/WebSocket
  --host <0.0.0.0>     alamat bind (0.0.0.0 = bisa diakses HP lain di LAN)
  --db <berkas>        lokasi basis data SQLite (default data/amanahku.db)
  --www                sajikan aplikasi web dari folder www/ (bawaan: aktif bila ada)
  --no-www             jangan sajikan aplikasi web (API saja)
  --setup u:p:Nama     buat workspace + akun OWNER pertama (sekali saja)
  --new-pin            cetak PIN ruang baru (untuk pairing HP Scanner)
  --status             tampilkan status workspace lalu keluar
`);
}

/* ---------------- basis data ---------------- */
function openDb(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const raw = new DatabaseSync(file);
    raw.exec('PRAGMA journal_mode = WAL');
    raw.exec('PRAGMA foreign_keys = OFF');
    raw.exec('PRAGMA busy_timeout = 5000');
    const norm = v => (v === undefined ? null : (typeof v === 'boolean' ? (v ? 1 : 0) : v));
    return {
        raw,
        all(sql, params) { return raw.prepare(sql).all(...(params || []).map(norm)); },
        get(sql, params) { return raw.prepare(sql).get(...(params || []).map(norm)); },
        run(sql, params) { return raw.prepare(sql).run(...(params || []).map(norm)); },
        exec(sql) { raw.exec(sql); },
        close() { try { raw.close(); } catch (e) {} }
    };
}

/* ---------------- utilitas HTTP ---------------- */
const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json'
};

function sendJson(res, status, obj, extra) {
    const body = Buffer.from(JSON.stringify(obj));
    res.writeHead(status, Object.assign({
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store'
    }, extra || {}));
    res.end(body);
}

function readBody(req, limit) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', c => {
            size += c.length;
            if (size > limit) {
                reject(new Error('body terlalu besar'));
                req.destroy();
                return;
            }
            chunks.push(c);
        });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

function staticFile(wwwRoot, urlPath) {
    const clean = decodeURIComponent((urlPath || '/').split('?')[0]);
    let rel = clean.replace(/^\/+/, '');
    if (!rel || rel.endsWith('/')) rel += 'index.html';
    const file = path.join(wwwRoot, rel);
    if (!file.startsWith(wwwRoot)) return null;
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    return file;
}

/* ---------------- server utama ---------------- */
function start(options) {
    const opt = Object.assign(parseArgs(process.argv), options || {});
    const db = openDb(opt.db);
    const core = createCore({
        db,
        log(level, msg) { if (level === 'error') console.error('[core]', msg); }
    });

    // Jejak perangkat yang menghubungi server (10 menit terakhir) — untuk diagnosa
    // "PC saya sampai ke server atau tidak". Hanya diagnostik, bukan data penting.
    const peers = new Map();
    const PEER_TTL = 10 * 60 * 1000;
    function notePeer(ip) {
        const key = String(ip || '').trim().replace(/^::ffff:/, '');
        if (!key) return;
        const cur = peers.get(key);
        if (cur) { cur.last = Date.now(); cur.hits++; }
        else peers.set(key, { ip: key, last: Date.now(), hits: 1 });
        if (peers.size > 32) {
            let oldest = null;
            peers.forEach(v => { if (!oldest || v.last < oldest.last) oldest = v; });
            if (oldest && oldest.ip !== key) peers.delete(oldest.ip);
        }
    }
    function peerList() {
        const batas = Date.now() - PEER_TTL;
        return Array.from(peers.values())
            .filter(p => p.last >= batas)
            .sort((a, b) => b.last - a.last)
            .slice(0, 8)
            .map(p => ({ ip: p.ip, last: p.last, hits: p.hits, self: p.ip === '127.0.0.1' || p.ip === '::1' }));
    }

    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
        const cors = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
            'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS'
        };
        if (req.method === 'OPTIONS') {
            res.writeHead(204, cors);
            res.end();
            return;
        }
        if (url.pathname.startsWith('/api/')) {
            let body = {};
            if (req.method !== 'GET' && req.method !== 'HEAD') {
                try {
                    const raw = await readBody(req, 12 * 1024 * 1024);
                    body = raw ? JSON.parse(raw) : {};
                } catch (e) {
                    sendJson(res, 400, { error: 'bad_json', message: 'Isi permintaan bukan JSON yang sah.' }, cors);
                    return;
                }
            }
            const auth = req.headers.authorization || '';
            const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
            const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
            notePeer(ip);
            const out = core.handle({
                method: req.method,
                path: url.pathname,
                query: Object.fromEntries(url.searchParams.entries()),
                body,
                token,
                ip
            });
            // /api/status juga melaporkan perangkat yang pernah menghubungi (diagnosa).
            if (url.pathname === '/api/status' && out.status === 200 && out.json) {
                out.json.devices = peerList();
            }
            sendJson(res, out.status, out.json, cors);
            return;
        }

        if (opt.www) {
            let file = staticFile(opt.www, url.pathname);
            if (!file && !path.extname(url.pathname)) file = path.join(opt.www, 'index.html');
            if (file && fs.existsSync(file)) {
                const ext = path.extname(file).toLowerCase();
                const data = fs.readFileSync(file);
                res.writeHead(200, {
                    'Content-Type': MIME[ext] || 'application/octet-stream',
                    'Content-Length': data.length,
                    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300'
                });
                res.end(data);
                return;
            }
        }

        sendJson(res, 404, { error: 'not_found', message: 'Alamat tidak ditemukan.' });
    });

    const wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
        if (url.pathname !== '/ws') {
            socket.destroy();
            return;
        }
        const token = url.searchParams.get('token');
        wss.handleUpgrade(req, socket, head, ws => {
            const handle = core.realtimeConnect({
                token,
                send(obj) {
                    if (ws.readyState === 1) ws.send(JSON.stringify(obj));
                }
            });
            if (!handle) {
                ws.close(4001, 'unauthorized');
                return;
            }
            ws.on('message', data => handle.message(data.toString()));
            ws.on('close', () => handle.close());
            ws.on('error', () => handle.close());
        });
    });

    const pinger = setInterval(() => {
        wss.clients.forEach(ws => {
            if (ws.isAlive === false) { ws.terminate(); return; }
            ws.isAlive = false;
            try { ws.ping(); } catch (e) {}
        });
    }, 30000);
    wss.on('connection', ws => {
        ws.isAlive = true;
        ws.on('pong', () => { ws.isAlive = true; });
    });
    pinger.unref && pinger.unref();

    return new Promise((resolve, reject) => {
        server.on('error', reject);
        server.listen(opt.port, opt.host, () => {
            const info = core.status();
            console.log('');
            console.log('  AmanahKu — server lokal aktif');
            console.log('  ---------------------------------------------');
            console.log('  Alamat di HP ini   : http://127.0.0.1:' + opt.port);
            for (const ip of lanAddresses()) {
                console.log('  Alamat LAN         : http://' + ip + ':' + opt.port);
            }
            console.log('  Basis data         : ' + opt.db);
            console.log('  Workspace          : ' + (info.setup ? (info.workspaceName + ' (' + info.room + ')') : 'belum ada — jalankan --setup'));
            if (opt.www) console.log('  Aplikasi web (www) : disajikan dari ' + opt.www);
            console.log('');
            resolve({ server, wss, core, db, port: opt.port, close: () => closeAll() });
        });

        function closeAll() {
            clearInterval(pinger);
            try { wss.close(); } catch (e) {}
            try { server.close(); } catch (e) {}
            try { core.close(); } catch (e) {}
            db.close();
        }
    });
}

function lanAddresses() {
    const out = [];
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
        for (const ni of nets[name] || []) {
            if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
        }
    }
    return out;
}

/* ---------------- perintah CLI ---------------- */
async function main() {
    const opt = parseArgs(process.argv);
    if (opt.help) { usage(); return; }

    if (opt.showStatus) {
        const db = openDb(opt.db);
        const core = createCore({ db });
        const st = core.status();
        console.log(JSON.stringify(st, null, 2));
        db.close();
        return;
    }

    if (opt.setup) {
        const parts = opt.setup.split(':');
        if (parts.length < 3) {
            console.error('Format --setup: username:password:Nama');
            process.exit(1);
        }
        const [username, password, ...rest] = parts;
        const name = rest.join(':');
        const db = openDb(opt.db);
        const core = createCore({ db });
        try {
            const r = core.handle({
                method: 'POST', path: '/api/setup', body: {
                    workspaceName: 'Tim ' + name, name, username, password, deviceName: 'Server CLI', platform: 'node'
                }, ip: '127.0.0.1'
            });
            if (r.status !== 200) {
                console.error('Gagal setup: ' + (r.json.message || r.json.error));
                db.close();
                process.exitCode = 1;
                return;
            }
            console.log('');
            console.log('  Workspace dibuat.');
            console.log('  Room ID : ' + r.json.pair.room);
            console.log('  PIN     : ' + r.json.pair.pin + '   (catat! dipakai saat pairing HP Scanner)');
            console.log('  Owner   : ' + username + ' (' + name + ')');
            console.log('');
        } finally {
            db.close();
        }
        return;
    }

    if (opt.newPin) {
        const db = openDb(opt.db);
        const ws = db.get('SELECT * FROM workspaces LIMIT 1');
        if (!ws) { console.error('Belum ada workspace. Jalankan --setup dulu.'); db.close(); process.exitCode = 1; return; }
        const pin = String(AKCrypto.randomInt(1000000)).padStart(6, '0');
        db.run('UPDATE workspaces SET pin_hash = ? WHERE id = ?', [AKCrypto.hashPassword(pin), ws.id]);
        console.log('Room ID : ' + ws.room_code);
        console.log('PIN baru: ' + pin);
        db.close();
        return;
    }

    const inst = await start(opt);
    const shutdown = () => {
        console.log('\n  Menghentikan server…');
        inst.close();
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

if (require.main === module) {
    main().catch(e => {
        console.error('Gagal menjalankan server:', e && e.message ? e.message : e);
        process.exit(1);
    });
}

module.exports = { start, openDb, lanAddresses, parseArgs };
