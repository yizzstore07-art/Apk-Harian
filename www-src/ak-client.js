/*
 * AmanahKu — klien Team Workspace.
 *
 * Satu jalur kode untuk tiga tempat:
 *   1. APK di HP Operator/Scanner  → jembatan native AkLocalServer (HTTP + WebSocket asli)
 *   2. Browser biasa (www/ disajikan server Node) → fetch + WebSocket
 *   3. Pengujian jsdom            → fetch + WebSocket ke server uji
 *
 * Isi: penyimpanan sesi, API, realtime dengan sambung ulang otomatis,
 * antrean data saat koneksi putus, dan status server.
 */
(function (root) {
    'use strict';

    const STORE_KEY = 'amanahku.team.v1';
    const QUEUE_KEY = 'amanahku.team.queue.v1';
    const DEFAULT_PORT = 8787;

    function nowMs() { return Date.now(); }

    function readJson(key, fallback) {
        try {
            const raw = root.localStorage ? root.localStorage.getItem(key) : null;
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return parsed === null || parsed === undefined ? fallback : parsed;
        } catch (e) { return fallback; }
    }

    function writeJson(key, value) {
        try { root.localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
    }

    function nativePlugin() {
        try {
            const cap = root.Capacitor;
            if (cap && cap.Plugins && cap.Plugins.AkLocalServer) return cap.Plugins.AkLocalServer;
        } catch (e) {}
        return null;
    }

    function sameOrigin() {
        try {
            const loc = root.location;
            if (!loc) return '';
            if (loc.protocol !== 'http:' && loc.protocol !== 'https:') return '';
            if (!loc.host) return '';
            return loc.protocol + '//' + loc.host;
        } catch (e) { return ''; }
    }

    function normalizeBase(url) {
        let u = String(url || '').trim();
        if (!u) return '';
        if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
        return u.replace(/\/+$/, '');
    }

    const client = {
        baseUrl: '',
        token: null,
        user: null,
        workspace: null,
        deviceName: 'HP',
        state: 'offline',        // offline | connecting | online
        lastError: '',
        lastSeenAt: 0,
        serverInfo: null,
        pending: [],
        listeners: {},
        _ws: null,
        _wsId: null,
        _retry: 0,
        _timer: null,
        _pingTimer: null,
        _manualClose: false,
        _plugin: null,

        /* ---------------- inisialisasi ---------------- */
        init(options) {
            const opt = options || {};
            this._plugin = nativePlugin();
            const saved = readJson(STORE_KEY, {});
            // Browser PC/laptop: halaman disajikan langsung oleh server HP Operator,
            // jadi alamat API = origin halaman itu sendiri (tanpa mengetik IP).
            // Server HP (APK): tetap 127.0.0.1. Berkas lokal (file://) tetap kosong.
            const origin = sameOrigin();
            this.baseUrl = normalizeBase(opt.baseUrl || saved.baseUrl ||
                (this._plugin ? 'http://127.0.0.1:' + DEFAULT_PORT : origin));
            this.token = saved.token || null;
            this.user = saved.user || null;
            this.workspace = saved.workspace || null;
            this.deviceName = saved.deviceName || '';
            this.pending = readJson(QUEUE_KEY, []);
            this._emit('change', this.snapshot());
            return this;
        },

        isNative() { return !!this._plugin; },

        save() {
            writeJson(STORE_KEY, {
                baseUrl: this.baseUrl, token: this.token, user: this.user,
                workspace: this.workspace, deviceName: this.deviceName
            });
        },

        setBaseUrl(url) {
            const next = normalizeBase(url);
            if (next === this.baseUrl) return;
            this.baseUrl = next;
            this.disconnect();
            this.save();
            this._emit('change', this.snapshot());
        },

        snapshot() {
            return {
                state: this.state, baseUrl: this.baseUrl, user: this.user,
                workspace: this.workspace, pending: this.pending.length,
                lastError: this.lastError, online: this.state === 'online',
                serverInfo: this.serverInfo, isNative: this.isNative()
            };
        },

        /* ---------------- event ---------------- */
        on(type, fn) {
            (this.listeners[type] = this.listeners[type] || []).push(fn);
            return () => {
                const list = this.listeners[type] || [];
                const i = list.indexOf(fn);
                if (i >= 0) list.splice(i, 1);
            };
        },

        _emit(type, data) {
            for (const fn of (this.listeners[type] || []).slice()) {
                try { fn(data); } catch (e) { /* jangan hentikan alur karena satu pendengar */ }
            }
        },

        _setState(state, error) {
            const changed = this.state !== state || (error && error !== this.lastError);
            this.state = state;
            this.lastError = error || '';
            if (changed) this._emit('change', this.snapshot());
            this._emit('status', { state, error: this.lastError });
        },

        /* ---------------- HTTP ---------------- */
        async request(method, path, body, options) {
            const opt = options || {};
            const base = opt.baseUrl || this.baseUrl;
            if (!base && !this._plugin) throw new Error('Alamat server belum diatur.');
            const token = opt.token === undefined ? this.token : opt.token;
            const payload = body === undefined ? null : JSON.stringify(body);
            if (this._plugin) {
                const res = await this._plugin.request({
                    baseUrl: base, method, path, token: token || '',
                    bodyJson: payload || ''
                });
                let json = null;
                try { json = res && res.body ? JSON.parse(res.body) : null; } catch (e) { json = null; }
                return { status: (res && res.status) || 0, json };
            }
            const headers = { 'Content-Type': 'application/json' };
            if (token) headers.Authorization = 'Bearer ' + token;
            const res = await fetch(base + path, {
                method, headers,
                body: payload === null ? undefined : payload
            });
            let json = null;
            try { json = await res.json(); } catch (e) { json = null; }
            return { status: res.status, json };
        },

        async health(baseUrl) {
            try {
                const r = await this.request('GET', '/api/status', undefined, { baseUrl: baseUrl || this.baseUrl, token: null });
                if (r.status !== 200 || !r.json) return null;
                this.serverInfo = r.json;
                return r.json;
            } catch (e) {
                return null;
            }
        },

        /* ---------------- sesi ---------------- */
        setSession(payload) {
            this.token = payload.token;
            this.user = payload.user;
            this.workspace = payload.workspace;
            this.save();
            this.pending = this.pending;
            this._emit('change', this.snapshot());
        },

        clearSession() {
            this.token = null;
            this.user = null;
            this.workspace = null;
            this.disconnect();
            this.save();
            this._emit('change', this.snapshot());
        },

        /* ---------------- realtime ---------------- */
        connect() {
            if (!this.token || !this.baseUrl) return;
            if (this.state === 'online' || this.state === 'connecting') return;
            this._manualClose = false;
            this._openSocket();
        },

        _openSocket() {
            clearTimeout(this._timer);
            this._setState('connecting');
            const wsBase = this.baseUrl.replace(/^http/i, 'ws') + '/ws?token=' + encodeURIComponent(this.token);
            if (this._plugin) {
                const id = 'w' + Math.random().toString(36).slice(2, 10);
                this._wsId = id;
                const offMsg = this._onNativeMessage || (this._onNativeMessage = true) && false;
                if (!this._nativeBound) {
                    this._nativeBound = true;
                    this._plugin.addListener('wsMessage', ev => {
                        if (!ev || ev.connId !== this._wsId) return;
                        this._handleIncoming(ev.data);
                    });
                    this._plugin.addListener('wsClosed', ev => {
                        if (!ev || ev.connId !== this._wsId) return;
                        this._ws = null;
                        this._scheduleRetry(ev.reason);
                    });
                }
                this._plugin.wsOpen({ baseUrl: this.baseUrl, token: this.token, connId: id })
                    .then(res => {
                        if (!res || !res.ok) {
                            this._scheduleRetry(res && res.error);
                        }
                    })
                    .catch(e => this._scheduleRetry(e && e.message));
                this._startPing();
                return;
            }
            try {
                const ws = new WebSocket(wsBase);
                this._ws = ws;
                ws.onopen = () => {
                    this._retry = 0;
                    this._setState('online');
                    this._startPing();
                    this._emit('open');
                };
                ws.onmessage = ev => this._handleIncoming(ev.data);
                ws.onclose = () => {
                    this._ws = null;
                    this._scheduleRetry('Koneksi terputus');
                };
                ws.onerror = () => {};
            } catch (e) {
                this._scheduleRetry(e.message);
            }
        },

        _startPing() {
            clearInterval(this._pingTimer);
            // Denyut + pengawas: bila 35 detik tidak ada kabar padahal status "online",
            // socket dianggap mati (umum di WebView Android) lalu disambung ulang.
            this._pingTimer = setInterval(() => {
                if (this.state === 'online' && this.lastSeenAt && (nowMs() - this.lastSeenAt) > 35000) {
                    this._forceReconnect('Tidak ada kabar dari server');
                    return;
                }
                this.send({ t: 'ping' });
            }, 20000);
        },

        /** Putuskan lalu sambung lagi segera (dipakai pengawas & saat app kembali aktif). */
        _forceReconnect(reason) {
            clearTimeout(this._timer);
            if (this._plugin && this._wsId) {
                this._plugin.wsClose({ connId: this._wsId }).catch(() => {});
                this._wsId = null;
            }
            if (this._ws) { try { this._ws.close(); } catch (e) {} this._ws = null; }
            this._retry = 0;
            this._manualClose = false;
            this._setState('connecting', reason || '');
            clearTimeout(this._timer);
            this._timer = setTimeout(() => this._openSocket(), 300);
        },

        /** Dipanggil saat aplikasi kembali ke depan: pastikan realtime hidup lagi. */
        resume() {
            if (!this.token) return;
            if (this.state === 'online' && this.lastSeenAt && (nowMs() - this.lastSeenAt) < 35000) {
                this.send({ t: 'ping' });
                return;
            }
            this._forceReconnect('Aplikasi aktif kembali');
        },

        _scheduleRetry(reason) {
            if (this._manualClose) {
                clearInterval(this._pingTimer);
                this._setState('offline');
                return;
            }
            this._setState('offline', reason || 'Koneksi terputus');
            const delay = Math.min(30000, 1000 * Math.pow(1.6, Math.min(8, this._retry++)));
            clearTimeout(this._timer);
            this._timer = setTimeout(() => {
                this._openSocket();
            }, delay);
        },

        disconnect() {
            this._manualClose = true;
            clearTimeout(this._timer);
            clearInterval(this._pingTimer);
            if (this._plugin && this._wsId) {
                this._plugin.wsClose({ connId: this._wsId }).catch(() => {});
            }
            if (this._ws) {
                try { this._ws.close(); } catch (e) {}
            }
            this._ws = null;
            this._setState('offline');
        },

        send(obj) {
            if (!this._ws && !this._plugin) return false;
            const data = JSON.stringify(obj);
            if (this._plugin) {
                if (!this._wsId) return false;
                this._plugin.wsSend({ connId: this._wsId, data }).catch(() => {});
                return true;
            }
            if (!this._ws || this._ws.readyState !== 1) return false;
            this._ws.send(data);
            return true;
        },

        _handleIncoming(raw) {
            let msg;
            try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
            if (!msg || !msg.t) return;
            this.lastSeenAt = nowMs();
            if (msg.t === 'hello') {
                this._retry = 0;
                this._setState('online');
                this._emit('open');
                this.flushQueue();
            }
            if (msg.t === 'presence') this._emit('presence', msg);
            this._emit('event', msg);
            this._emit('_' + msg.t, msg);
        },

        /* ---------------- antrean saat putus ---------------- */
        queue(kind, payload) {
            const item = Object.assign({ id: 'q-' + Math.random().toString(36).slice(2, 10) + nowMs().toString(36), kind, at: nowMs() }, payload);
            this.pending.push(item);
            writeJson(QUEUE_KEY, this.pending);
            this._emit('change', this.snapshot());
            this._emit('queued', item);
            return item;
        },

        pendingOf(kind) {
            return this.pending.filter(p => p.kind === kind);
        },

        async flushQueue() {
            if (!this.token || !this.pending.length) return { sent: 0 };
            const scans = this.pendingOf('scan');
            const chats = this.pendingOf('chat');
            let sent = 0;
            if (scans.length) {
                try {
                    const r = await this.request('POST', '/api/scans/batch', {
                        items: scans.map(s => ({ barcode: s.barcode, note: s.note || null, clientId: s.id }))
                    });
                    if (r.status === 200 && r.json && Array.isArray(r.json.results)) {
                        const done = {};
                        r.json.results.forEach((res, i) => {
                            if (res.ok) done[scans[i].id] = true;
                        });
                        this.pending = this.pending.filter(p => !done[p.id]);
                        sent += scans.filter(s => done[s.id]).length;
                        writeJson(QUEUE_KEY, this.pending);
                    }
                } catch (e) { /* tetap di antrean */ }
            }
            for (const chat of chats.slice()) {
                try {
                    const r = await this.request('POST', '/api/chat/messages', {
                        roomId: chat.roomId, body: chat.body, barcode: chat.barcode || null
                    });
                    if (r.status === 200) {
                        this.pending = this.pending.filter(p => p.id !== chat.id);
                        sent++;
                    }
                } catch (e) { break; }
            }
            writeJson(QUEUE_KEY, this.pending);
            this._emit('change', this.snapshot());
            this._emit('flushed', { sent });
            return { sent };
        },

        /* ---------------- utilitas untuk UI ---------------- */
        deviceLabel() {
            if (this.deviceName) return this.deviceName;
            const ua = (root.navigator && root.navigator.userAgent) || '';
            let name = 'HP';
            const m = ua.match(/Android[^;]*;\s*([^)]+)\)/);
            if (m) name = m[1].split(' Build')[0].trim();
            else if (/iPhone/.test(ua)) name = 'iPhone';
            else if (/Windows/.test(ua)) name = 'Windows';
            else if (/Mac OS X/.test(ua)) name = 'Mac';
            else if (/Linux/.test(ua)) name = 'Linux';
            // Browser PC/laptop: sebutkan browser agar daftar perangkat mudah dibedakan.
            if (!this._plugin && /^(Windows|Mac|Linux)$/.test(name)) {
                const br = /Edg\//.test(ua) ? 'Edge'
                    : /OPR\//.test(ua) ? 'Opera'
                    : /Chrome\//.test(ua) ? 'Chrome'
                    : /Firefox\//.test(ua) ? 'Firefox'
                    : /Safari\//.test(ua) ? 'Safari' : '';
                if (br) name = name + ' · ' + br;
            }
            this.deviceName = name.slice(0, 40);
            this.save();
            return this.deviceName;
        },

        pairUri(extra) {
            const e = extra || {};
            const ws = this.workspace || {};
            // host boleh ditimpa (mis. IP LAN hasil penemuan) supaya QR bisa dipakai HP lain.
            const host = String(e.host || this.baseUrl || '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
            const params = [
                'h=' + encodeURIComponent(host),
                'r=' + encodeURIComponent(e.room || ws.room || ''),
                'n=' + encodeURIComponent(e.pin || ''),
                'i=' + encodeURIComponent(e.invite || '')
            ];
            return 'amanahku://pair?' + params.join('&');
        }
    };

    root.AKClient = client;
})(typeof globalThis !== 'undefined' ? globalThis : this);
