/*
 * AmanahKu — pembuat QR Code (byte mode, ECC M, versi 1–10) tanpa dependensi.
 *
 * Dipakai untuk pairing HP Scanner: QR berisi alamat server + Room ID + PIN + kode undangan.
 * Hasilnya diuji dengan decoder jsQR (lihat scripts/test-web.js) supaya benar-benar
 * bisa dipindai, bukan sekadar gambar kotak-kotak.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.AKQR = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    // Level M: [versi] = { ec: byte ECC per blok, blocks: [{n, data}], align: [titik tengah] }
    const VERSIONS = {
        1: { ec: 10, blocks: [{ n: 1, data: 16 }], align: [] },
        2: { ec: 16, blocks: [{ n: 1, data: 28 }], align: [6, 18] },
        3: { ec: 26, blocks: [{ n: 1, data: 44 }], align: [6, 22] },
        4: { ec: 18, blocks: [{ n: 2, data: 32 }], align: [6, 26] },
        5: { ec: 24, blocks: [{ n: 2, data: 43 }], align: [6, 30] },
        6: { ec: 16, blocks: [{ n: 4, data: 27 }], align: [6, 34] },
        7: { ec: 18, blocks: [{ n: 4, data: 31 }], align: [6, 22, 38] },
        8: { ec: 22, blocks: [{ n: 2, data: 38 }, { n: 2, data: 39 }], align: [6, 24, 42] },
        9: { ec: 22, blocks: [{ n: 3, data: 36 }, { n: 2, data: 37 }], align: [6, 26, 46] },
        10: { ec: 26, blocks: [{ n: 4, data: 43 }, { n: 1, data: 44 }], align: [6, 28, 50] }
    };

    const REMAINDER = { 1: 0, 2: 7, 3: 7, 4: 7, 5: 7, 6: 7, 7: 0, 8: 0, 9: 0, 10: 0 };

    /* ---- GF(256) untuk Reed–Solomon ---- */
    const EXP = new Uint8Array(512);
    const LOG = new Uint8Array(256);
    (function initGf() {
        let x = 1;
        for (let i = 0; i < 255; i++) {
            EXP[i] = x;
            LOG[x] = i;
            x <<= 1;
            if (x & 0x100) x ^= 0x11d;
        }
        for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
    })();

    function gm(a, b) {
        if (a === 0 || b === 0) return 0;
        return EXP[LOG[a] + LOG[b]];
    }

    function rsGenerator(degree) {
        let poly = [1];
        for (let i = 0; i < degree; i++) {
            const next = new Array(poly.length + 1).fill(0);
            for (let j = 0; j < poly.length; j++) {
                next[j] ^= poly[j];
                next[j + 1] ^= gm(poly[j], EXP[i]);
            }
            poly = next;
        }
        return poly;
    }

    function rsEncode(data, ecLen) {
        const gen = rsGenerator(ecLen);
        const res = new Array(ecLen).fill(0);
        for (const byte of data) {
            const factor = byte ^ res[0];
            res.shift();
            res.push(0);
            for (let i = 0; i < ecLen; i++) res[i] ^= gm(gen[i + 1], factor);
        }
        return res;
    }

    function utf8Bytes(s) {
        const out = [];
        for (const ch of unescape(encodeURIComponent(String(s)))) out.push(ch.charCodeAt(0));
        return out;
    }

    function pickVersion(byteLen) {
        for (let v = 1; v <= 10; v++) {
            const spec = VERSIONS[v];
            let dataCw = 0;
            for (const b of spec.blocks) dataCw += b.n * b.data;
            const countBits = v < 10 ? 8 : 16;
            const need = 4 + countBits + byteLen * 8;
            if (need <= dataCw * 8) return v;
        }
        return null;
    }

    function buildCodewords(bytes, version) {
        const spec = VERSIONS[version];
        let dataCw = 0;
        for (const b of spec.blocks) dataCw += b.n * b.data;
        const bits = [];
        const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
        push(0b0100, 4);
        push(bytes.length, version < 10 ? 8 : 16);
        for (const b of bytes) push(b, 8);
        const cap = dataCw * 8;
        for (let i = 0; i < 4 && bits.length < cap; i++) bits.push(0);
        while (bits.length % 8) bits.push(0);
        const words = [];
        for (let i = 0; i < bits.length; i += 8) {
            let v = 0;
            for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
            words.push(v);
        }
        const padBytes = [0xec, 0x11];
        let p = 0;
        while (words.length < dataCw) words.push(padBytes[p++ % 2]);

        // bagi ke blok
        const blocks = [];
        let off = 0;
        for (const b of spec.blocks) {
            for (let i = 0; i < b.n; i++) {
                const chunk = words.slice(off, off + b.data);
                off += b.data;
                blocks.push({ data: chunk, ec: rsEncode(chunk, spec.ec) });
            }
        }
        // interleave data lalu ECC
        const out = [];
        const maxData = Math.max(...blocks.map(b => b.data.length));
        for (let i = 0; i < maxData; i++) {
            for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
        }
        for (let i = 0; i < spec.ec; i++) {
            for (const b of blocks) out.push(b.ec[i]);
        }
        return out;
    }

    function formatBits(mask) {
        const data = (0b00 << 3) | mask; // 00 = level M
        let rem = data;
        for (let i = 0; i < 10; i++) rem = ((rem << 1) ^ ((rem >>> 9) * 0x537)) & 0x7ff;
        return (((data << 10) | rem) ^ 0x5412) & 0x7fff;
    }

    function versionBits(version) {
        let rem = version;
        for (let i = 0; i < 12; i++) rem = ((rem << 1) ^ ((rem >>> 11) * 0x1f25)) & 0x1fff;
        return ((version << 12) | rem) & 0x3ffff;
    }

    function maskFn(mask, y, x) {
        switch (mask) {
            case 0: return (y + x) % 2 === 0;
            case 1: return y % 2 === 0;
            case 2: return x % 3 === 0;
            case 3: return (y + x) % 3 === 0;
            case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
            case 5: return ((y * x) % 2) + ((y * x) % 3) === 0;
            case 6: return (((y * x) % 2) + ((y * x) % 3)) % 2 === 0;
            case 7: return (((y + x) % 2) + ((y * x) % 3)) % 2 === 0;
            default: return false;
        }
    }

    function makeBase(version) {
        const size = version * 4 + 17;
        const modules = [];
        const reserved = [];
        for (let y = 0; y < size; y++) {
            modules.push(new Array(size).fill(0));
            reserved.push(new Array(size).fill(false));
        }
        const set = (y, x, v) => {
            if (y < 0 || x < 0 || y >= size || x >= size) return;
            modules[y][x] = v ? 1 : 0;
            reserved[y][x] = true;
        };

        // pola pencari + pemisah
        for (const [oy, ox] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
            for (let y = -1; y <= 7; y++) {
                for (let x = -1; x <= 7; x++) {
                    const yy = oy + y, xx = ox + x;
                    if (yy < 0 || xx < 0 || yy >= size || xx >= size) continue;
                    const inside = y >= 0 && y <= 6 && x >= 0 && x <= 6;
                    const dark = inside && (y === 0 || y === 6 || x === 0 || x === 6 || (y >= 2 && y <= 4 && x >= 2 && x <= 4));
                    set(yy, xx, dark ? 1 : 0);
                }
            }
        }
        // pola waktu
        for (let i = 8; i < size - 8; i++) {
            const v = i % 2 === 0 ? 1 : 0;
            set(6, i, v);
            set(i, 6, v);
        }
        // pola penyelaras
        const centers = VERSIONS[version].align;
        for (let i = 0; i < centers.length; i++) {
            for (let j = 0; j < centers.length; j++) {
                const last = centers.length - 1;
                if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
                const cy = centers[i], cx = centers[j];
                for (let dy = -2; dy <= 2; dy++) {
                    for (let dx = -2; dx <= 2; dx++) {
                        const dark = Math.max(Math.abs(dy), Math.abs(dx)) !== 1;
                        set(cy + dy, cx + dx, dark ? 1 : 0);
                    }
                }
            }
        }
        // modul gelap tetap
        set(size - 8, 8, 1);
        // area format
        for (let i = 0; i < 9; i++) {
            if (!reserved[8][i]) set(8, i, 0);
            if (!reserved[i][8]) set(i, 8, 0);
        }
        for (let i = 0; i < 8; i++) {
            set(8, size - 1 - i, 0);
            set(size - 1 - i, 8, 0);
        }
        // area info versi (v7+)
        if (version >= 7) {
            for (let i = 0; i < 6; i++) {
                for (let j = 0; j < 3; j++) {
                    set(size - 11 + j, i, 0);
                    set(i, size - 11 + j, 0);
                }
            }
        }
        return { size, modules, reserved };
    }

    function placeData(base, codewords, version, mask) {
        const { size, modules, reserved } = base;
        const bits = [];
        for (const cw of codewords) for (let i = 7; i >= 0; i--) bits.push((cw >>> i) & 1);
        for (let i = 0; i < (REMAINDER[version] || 0); i++) bits.push(0);

        let idx = 0;
        let upward = true;
        for (let x = size - 1; x >= 1; x -= 2) {
            if (x === 6) x = 5;
            for (let i = 0; i < size; i++) {
                const y = upward ? size - 1 - i : i;
                for (let dx = 0; dx < 2; dx++) {
                    const xx = x - dx;
                    if (reserved[y][xx]) continue;
                    let bit = idx < bits.length ? bits[idx] : 0;
                    idx++;
                    if (maskFn(mask, y, xx)) bit ^= 1;
                    modules[y][xx] = bit;
                }
            }
            upward = !upward;
        }
        return idx;
    }

    function writeFormat(modules, size, mask) {
        const bits = formatBits(mask);
        const bit = i => (bits >>> i) & 1;
        // salinan 1: kolom 8; salinan 2: baris 8 (urutan mengikuti spesifikasi QR)
        for (let i = 0; i < 15; i++) {
            const v = bit(i);
            if (i < 6) modules[i][8] = v;
            else if (i < 8) modules[i + 1][8] = v;
            else modules[size - 15 + i][8] = v;

            if (i < 8) modules[8][size - 1 - i] = v;
            else if (i < 9) modules[8][15 - i - 1 + 1] = v;
            else modules[8][15 - i - 1] = v;
        }
        modules[size - 8][8] = 1;
    }

    function writeVersion(modules, size, version) {
        if (version < 7) return;
        const bits = versionBits(version);
        for (let i = 0; i < 18; i++) {
            const bit = (bits >>> i) & 1;
            const a = Math.floor(i / 3), b = i % 3;
            modules[size - 11 + b][a] = bit;
            modules[a][size - 11 + b] = bit;
        }
    }

    function penalty(modules, size) {
        let score = 0;
        const at = (y, x) => modules[y][x];
        for (let y = 0; y < size; y++) {
            let run = 1;
            for (let x = 1; x < size; x++) {
                if (at(y, x) === at(y, x - 1)) run++;
                else { if (run >= 5) score += 3 + (run - 5); run = 1; }
            }
            if (run >= 5) score += 3 + (run - 5);
        }
        for (let x = 0; x < size; x++) {
            let run = 1;
            for (let y = 1; y < size; y++) {
                if (at(y, x) === at(y - 1, x)) run++;
                else { if (run >= 5) score += 3 + (run - 5); run = 1; }
            }
            if (run >= 5) score += 3 + (run - 5);
        }
        for (let y = 0; y < size - 1; y++) {
            for (let x = 0; x < size - 1; x++) {
                const v = at(y, x);
                if (v === at(y, x + 1) && v === at(y + 1, x) && v === at(y + 1, x + 1)) score += 3;
            }
        }
        const pattern = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
        const checkLine = line => {
            for (let i = 0; i + pattern.length <= line.length; i++) {
                let hit = true;
                for (let j = 0; j < pattern.length; j++) if (line[i + j] !== pattern[j]) { hit = false; break; }
                if (hit) score += 40;
            }
            const rev = pattern.slice().reverse();
            for (let i = 0; i + rev.length <= line.length; i++) {
                let hit = true;
                for (let j = 0; j < rev.length; j++) if (line[i + j] !== rev[j]) { hit = false; break; }
                if (hit) score += 40;
            }
        };
        for (let y = 0; y < size; y++) checkLine(modules[y]);
        for (let x = 0; x < size; x++) checkLine(modules.map(row => row[x]));
        let dark = 0;
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) dark += modules[y][x];
        const percent = (dark * 100) / (size * size);
        score += Math.floor(Math.abs(percent - 50) / 5) * 10;
        return score;
    }

    /** Buat matriks QR: {size, modules[y][x] = 0|1, version, mask}. */
    function build(text) {
        const bytes = utf8Bytes(text);
        const version = pickVersion(bytes.length);
        if (!version) throw new Error('Teks terlalu panjang untuk QR versi 1–10 (maks ±213 byte).');
        const codewords = buildCodewords(bytes, version);
        let best = null;
        for (let mask = 0; mask < 8; mask++) {
            const base = makeBase(version);
            placeData(base, codewords, version, mask);
            writeFormat(base.modules, base.size, mask);
            writeVersion(base.modules, base.size, version);
            const score = penalty(base.modules, base.size);
            if (!best || score < best.score) best = { score, modules: base.modules, size: base.size, version, mask };
        }
        return best;
    }

    /** SVG siap tampil (tanpa pustaka luar). */
    function svg(text, options) {
        const opt = options || {};
        const qr = build(text);
        const quiet = opt.quiet === undefined ? 2 : opt.quiet;
        const total = qr.size + quiet * 2;
        const fg = opt.dark || '#09090b';
        const bg = opt.light || '#ffffff';
        let path = '';
        for (let y = 0; y < qr.size; y++) {
            for (let x = 0; x < qr.size; x++) {
                if (qr.modules[y][x]) path += 'M' + (x + quiet) + ' ' + (y + quiet) + 'h1v1h-1z';
            }
        }
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" ' +
            'shape-rendering="crispEdges" width="100%" height="100%">' +
            '<rect width="' + total + '" height="' + total + '" fill="' + bg + '"/>' +
            '<path d="' + path + '" fill="' + fg + '"/></svg>';
    }

    /** Data URL untuk <img>. */
    function dataUrl(text, options) {
        return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg(text, options))));
    }

    return { build, svg, dataUrl, VERSIONS };
});
