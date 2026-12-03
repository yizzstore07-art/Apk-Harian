/*
 * AmanahKu — kriptografi kecil tanpa dependensi (SHA-256, HMAC-SHA256, PBKDF2).
 *
 * Dipakai bersama oleh:
 *   - server Node.js (server/ak-server.js)
 *   - host server di dalam aplikasi Android (WebView memuat berkas ini)
 *
 * Semua fungsi sinkron supaya bisa dipakai di jembatan native Android
 * (evaluateJavascript + @JavascriptInterface) tanpa Promise.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.AKCrypto = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const K = new Uint32Array([
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);

    // TextEncoder ada di Chrome/Android modern & Node, tetapi tidak di semua WebView lama
    // (dan tidak di jsdom), jadi disediakan cadangan UTF-8 manual.
    const encoder = (typeof TextEncoder === 'function') ? new TextEncoder() : null;

    function utf8Manual(str) {
        const out = [];
        for (let i = 0; i < str.length; i++) {
            let c = str.charCodeAt(i);
            if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
                const next = str.charCodeAt(i + 1);
                if (next >= 0xdc00 && next <= 0xdfff) {
                    c = 0x10000 + ((c - 0xd800) << 10) + (next - 0xdc00);
                    i++;
                }
            }
            if (c < 0x80) out.push(c);
            else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
            else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
            else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
        }
        return new Uint8Array(out);
    }

    function utf8(s) {
        if (s === undefined || s === null) return new Uint8Array(0);
        const str = String(s);
        return encoder ? encoder.encode(str) : utf8Manual(str);
    }

    function toBytes(v) {
        if (v instanceof Uint8Array) return v;
        if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        if (v instanceof ArrayBuffer) return new Uint8Array(v);
        return utf8(v);
    }

    function concat(parts) {
        let len = 0;
        for (const p of parts) len += p.length;
        const out = new Uint8Array(len);
        let off = 0;
        for (const p of parts) { out.set(p, off); off += p.length; }
        return out;
    }

    /** SHA-256 untuk byte apa pun. */
    function sha256(input) {
        const msg = toBytes(input);
        const bitLen = msg.length * 8;
        const padLen = ((msg.length + 9 + 63) >> 6) << 6;
        const buf = new Uint8Array(padLen);
        buf.set(msg);
        buf[msg.length] = 0x80;
        // panjang pesan 64-bit big endian
        const hi = Math.floor(bitLen / 0x100000000);
        const lo = bitLen >>> 0;
        buf[padLen - 8] = (hi >>> 24) & 0xff; buf[padLen - 7] = (hi >>> 16) & 0xff;
        buf[padLen - 6] = (hi >>> 8) & 0xff; buf[padLen - 5] = hi & 0xff;
        buf[padLen - 4] = (lo >>> 24) & 0xff; buf[padLen - 3] = (lo >>> 16) & 0xff;
        buf[padLen - 2] = (lo >>> 8) & 0xff; buf[padLen - 1] = lo & 0xff;

        const h = new Uint32Array([
            0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
            0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
        ]);
        const w = new Uint32Array(64);

        for (let off = 0; off < buf.length; off += 64) {
            for (let i = 0; i < 16; i++) {
                const j = off + i * 4;
                w[i] = (buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3];
            }
            for (let i = 16; i < 64; i++) {
                const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
                const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
                w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
            }
            let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
            for (let i = 0; i < 64; i++) {
                const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
                const ch = ((e & f) ^ (~e & g)) >>> 0;
                const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
                const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
                const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
                const t2 = (S0 + maj) >>> 0;
                hh = g; g = f; f = e;
                e = (d + t1) >>> 0;
                d = c; c = b; b = a;
                a = (t1 + t2) >>> 0;
            }
            h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0;
            h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
            h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0;
            h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
        }

        const out = new Uint8Array(32);
        for (let i = 0; i < 8; i++) {
            out[i * 4] = (h[i] >>> 24) & 0xff;
            out[i * 4 + 1] = (h[i] >>> 16) & 0xff;
            out[i * 4 + 2] = (h[i] >>> 8) & 0xff;
            out[i * 4 + 3] = h[i] & 0xff;
        }
        return out;
    }

    function rotr(x, n) {
        return ((x >>> n) | (x << (32 - n))) >>> 0;
    }

    /** HMAC-SHA256. */
    function hmacSha256(key, msg) {
        let k = toBytes(key);
        if (k.length > 64) k = sha256(k);
        const block = new Uint8Array(64);
        block.set(k);
        const ipad = new Uint8Array(64);
        const opad = new Uint8Array(64);
        for (let i = 0; i < 64; i++) {
            ipad[i] = block[i] ^ 0x36;
            opad[i] = block[i] ^ 0x5c;
        }
        return sha256(concat([opad, sha256(concat([ipad, toBytes(msg)]))]));
    }

    /** PBKDF2-HMAC-SHA256 (RFC 8018). */
    function pbkdf2(password, salt, iterations, dkLen) {
        const pw = toBytes(password);
        const s = toBytes(salt);
        const outLen = dkLen || 32;
        const blocks = Math.ceil(outLen / 32);
        const out = new Uint8Array(blocks * 32);
        for (let b = 1; b <= blocks; b++) {
            const idx = new Uint8Array([(b >>> 24) & 0xff, (b >>> 16) & 0xff, (b >>> 8) & 0xff, b & 0xff]);
            let u = hmacSha256(pw, concat([s, idx]));
            const acc = new Uint8Array(u);
            for (let i = 1; i < iterations; i++) {
                u = hmacSha256(pw, u);
                for (let j = 0; j < 32; j++) acc[j] ^= u[j];
            }
            out.set(acc, (b - 1) * 32);
        }
        return out.slice(0, outLen);
    }

    function hex(bytes) {
        let s = '';
        for (const b of toBytes(bytes)) s += b.toString(16).padStart(2, '0');
        return s;
    }

    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

    function b64(bytes) {
        const a = toBytes(bytes);
        let out = '';
        for (let i = 0; i < a.length; i += 3) {
            const b0 = a[i], b1 = a[i + 1], b2 = a[i + 2];
            out += B64[b0 >> 2];
            out += B64[((b0 & 3) << 4) | ((b1 || 0) >> 4)];
            out += i + 1 < a.length ? B64[((b1 & 15) << 2) | ((b2 || 0) >> 6)] : '=';
            out += i + 2 < a.length ? B64[b2 & 63] : '=';
        }
        return out;
    }

    function unb64(str) {
        const clean = String(str).replace(/[^A-Za-z0-9+/]/g, '');
        const out = new Uint8Array(Math.floor(clean.length * 3 / 4));
        let p = 0, buf = 0, bits = 0;
        for (const ch of clean) {
            buf = (buf << 6) | B64.indexOf(ch);
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                out[p++] = (buf >> bits) & 0xff;
            }
        }
        return out.slice(0, p);
    }

    function randomBytes(n) {
        const out = new Uint8Array(n);
        const c = (typeof globalThis !== 'undefined' && (globalThis.crypto || globalThis.msCrypto)) || null;
        if (c && typeof c.getRandomValues === 'function') {
            c.getRandomValues(out);
            return out;
        }
        // Cadangan (lingkungan tanpa Web Crypto): hanya dipakai bila tak ada pilihan.
        for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
        return out;
    }

    function randomToken(bytes) {
        return hex(randomBytes(bytes || 24));
    }

    /** Angka acak kriptografis dalam rentang [0, max). */
    function randomInt(max) {
        if (max <= 0) return 0;
        const buf = new Uint32Array(1);
        const limit = Math.floor(0x100000000 / max) * max;
        let v;
        do {
            const bytes = randomBytes(4);
            v = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
        } while (v >= limit);
        return v % max;
    }

    /** Pembanding waktu-tetap untuk string/byte. */
    function safeEqual(a, b) {
        const x = typeof a === 'string' ? utf8(a) : toBytes(a);
        const y = typeof b === 'string' ? utf8(b) : toBytes(b);
        if (x.length !== y.length) return false;
        let diff = 0;
        for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
        return diff === 0;
    }

    /* ------------------------------------------------------------------
     * Password: bcrypt (bcryptjs, cost 10) — format `$2b$10$...`
     * Cadangan PBKDF2-SHA256 40.000 iterasi untuk basis data lama; hash lama
     * otomatis ditingkatkan ke bcrypt saat pengguna berhasil login.
     * ------------------------------------------------------------------ */

    const ITERATIONS = 40000;
    const BCRYPT_ROUNDS = 10;

    /** Ambil implementasi bcryptjs (Node: require, WebView: global dari bcrypt.js). */
    function bcryptLib() {
        try {
            if (typeof module === 'object' && module && typeof module.require === 'function') {
                const mod = module.require('bcryptjs');
                if (mod && typeof mod.hashSync === 'function') return mod;
            }
        } catch (e) { /* bukan Node / tidak terpasang */ }
        const g = (typeof globalThis !== 'undefined') ? globalThis : null;
        if (g) {
            if (g.bcrypt && typeof g.bcrypt.hashSync === 'function') return g.bcrypt;
            if (g.dcodeIO && g.dcodeIO.bcrypt && typeof g.dcodeIO.bcrypt.hashSync === 'function') return g.dcodeIO.bcrypt;
        }
        return null;
    }

    function hashPassword(password, iterations) {
        const bc = bcryptLib();
        if (bc) {
            try { return bc.hashSync(String(password), BCRYPT_ROUNDS); } catch (e) { /* jatuh ke PBKDF2 */ }
        }
        const iter = iterations || ITERATIONS;
        const salt = randomBytes(16);
        const dk = pbkdf2(utf8(password), salt, iter, 32);
        return 'pbkdf2$sha256$' + iter + '$' + b64(salt) + '$' + b64(dk);
    }

    /** Apakah hash perlu dibuat ulang dengan algoritma terbaru (bcrypt)? */
    function bcryptReady() { return !!bcryptLib(); }

    function needsRehash(stored) {
        return !/^\$2[aby]\$\d{2}\$/.test(String(stored || ''));
    }

    function verifyPassword(password, stored) {
        if (typeof stored !== 'string') return false;
        if (stored.indexOf('$2') === 0) {
            const bc = bcryptLib();
            if (!bc) return false;                 // tanpa pustaka bcrypt, jangan pernah anggap cocok
            try { return bc.compareSync(String(password), stored) === true; } catch (e) { return false; }
        }
        const parts = stored.split('$');
        if (parts.length !== 5 || parts[0] !== 'pbkdf2' || parts[1] !== 'sha256') return false;
        const iter = parseInt(parts[2], 10);
        if (!iter || iter < 1000 || iter > 2000000) return false;
        const salt = unb64(parts[3]);
        const expected = unb64(parts[4]);
        const actual = pbkdf2(utf8(password), salt, iter, expected.length);
        return safeEqual(actual, expected);
    }

    /** Perkiraan kekuatan password (dipakai server & UI). */
    function passwordProblem(password, username) {
        const pw = String(password || '');
        if (pw.length < 8) return 'Password minimal 8 karakter.';
        if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password harus berisi huruf dan angka.';
        if (/^(password|12345678|qwerty|amanahku|admin123)/i.test(pw)) return 'Password terlalu mudah ditebak.';
        if (username && pw.toLowerCase() === String(username).toLowerCase()) return 'Password tidak boleh sama dengan username.';
        return null;
    }

    return {
        sha256, hmacSha256, pbkdf2, hex, b64, unb64,
        randomBytes, randomToken, randomInt, safeEqual,
        hashPassword, verifyPassword, passwordProblem, needsRehash, bcryptReady,
        BCRYPT_ROUNDS, ITERATIONS, utf8, concat, toBytes
    };
});
