/*
 * AmanahKu — host server di dalam APK.
 *
 * Di HP Operator, LocalServer.java membuka socket HTTP + WebSocket SUNGGUHAN lalu
 * menyerahkan setiap permintaan ke fungsi ini lewat jembatan WebView
 * (window.AKServerHost.handle). Inti logika server berjalan sekali di
 * shared/ak-core.js dengan basis data SQLite Android lewat AKNativeStore.
 *
 * Berkas ini tidak melakukan apa pun di browser biasa (tidak ada AKNativeStore),
 * jadi aman dimuat di semua perangkat.
 */
(function (root) {
    'use strict';

    let core = null;
    let outbox = [];
    const conns = new Map();

    function nativeStore() { return root.AKNativeStore || null; }

    function makeDb(store) {
        return {
            all(sql, params) {
                const raw = store.query(JSON.stringify({ sql: String(sql), params: params || [] }));
                const rows = JSON.parse(raw || '[]');
                return Array.isArray(rows) ? rows : [];
            },
            get(sql, params) {
                const rows = this.all(sql, params);
                return rows.length ? rows[0] : undefined;
            },
            run(sql, params) {
                const raw = store.execute(JSON.stringify({ sql: String(sql), params: params || [] }));
                try { return JSON.parse(raw || '{}'); } catch (e) { return {}; }
            },
            exec(sql) { store.exec(String(sql)); }
        };
    }

    function ensureCore() {
        if (core) return core;
        const store = nativeStore();
        if (!store) throw new Error('AKNativeStore tidak tersedia (bukan APK Operator)');
        if (!root.AKCore || !root.AKCrypto) throw new Error('modul inti server belum dimuat');
        core = root.AKCore.createCore({
            db: makeDb(store),
            log(level, msg) {
                try {
                    if (store.log) store.log(level + ': ' + msg);
                    else console.warn(level, msg);
                } catch (e) {}
            }
        });
        return core;
    }

    function reply(obj) {
        return Object.assign({ status: 200, json: null, error: null }, obj, { out: outbox });
    }

    /**
     * Titik masuk tunggal dari native. Mengembalikan OBJEK {status, json, out}
     * (evaluateJavascript Android mengubahnya menjadi JSON secara otomatis).
     */
    function handle(payload) {
        outbox = [];
        let req;
        try {
            req = typeof payload === 'string' ? JSON.parse(payload) : payload;
        } catch (e) {
            return { status: 400, json: { error: 'bad_request' }, out: [] };
        }
        try {
            const c = ensureCore();
            if (req.kind === 'ws.open') {
                const handleConn = c.realtimeConnect({
                    token: req.token,
                    send(obj) { outbox.push({ connId: req.connId, data: JSON.stringify(obj) }); }
                });
                if (handleConn) conns.set(req.connId, handleConn);
                return reply({ status: handleConn ? 200 : 401 });
            }
            if (req.kind === 'ws.msg') {
                const conn = conns.get(req.connId);
                if (conn) conn.message(req.data);
                return reply({ status: 200 });
            }
            if (req.kind === 'ws.close') {
                const conn = conns.get(req.connId);
                if (conn) conn.close();
                conns.delete(req.connId);
                return reply({ status: 200 });
            }
            if (req.kind === 'status') {
                return reply({ status: 200, json: c.status() });
            }
            const res = c.handle({
                method: req.method,
                path: req.path,
                query: req.query || {},
                body: req.body || {},
                token: req.token || null,
                ip: req.ip || '127.0.0.1'
            });
            return reply({ status: res.status, json: res.json });
        } catch (e) {
            const detail = e && e.message ? e.message : String(e);
            try { if (nativeStore() && nativeStore().log) nativeStore().log('core error: ' + detail); } catch (err) {}
            return reply({ status: 500, json: { error: 'server_error', message: detail } });
        }
    }

    /** Info untuk UI: apakah server native tersedia & berjalan. */
    function info() {
        return {
            available: !!nativeStore(),
            coreReady: !!core,
            connections: conns.size
        };
    }

    /** Varian string (untuk pengujian/diagnosa di browser). */
    function handleJson(payload) {
        return JSON.stringify(handle(payload));
    }

    root.AKServerHost = { handle, handleJson, info, _ensureCore: ensureCore };
})(typeof globalThis !== 'undefined' ? globalThis : this);
