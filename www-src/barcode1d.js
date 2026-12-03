/* ==========================================================================
   Pemindai barcode 1D (EAN-13 / EAN-8 / UPC-A / UPC-E / Code-128 / Code-39 / ITF) 100% offline.
   Tidak memakai Google Play Services / BarcodeDetector: semua hitungan di sini.

   Dipakai oleh fitur Scan Produk (www-src/market.js) sebagai cadangan bila
   BarcodeDetector bawaan HP tidak tersedia atau tidak mendukung format barcode
   batang (kasus umum: barcode produk susu/kemasan = EAN-13).

   API:  AKBarcode.decode({data, width, height}) -> "8994324300583" | null
         AKBarcode.decodeLine(bits)               -> string | null  (uji/internal)

   File ini juga bisa dipakai di Node (module.exports) supaya bisa diuji.
   ========================================================================== */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module && module.exports) {
        module.exports = api;
    } else {
        root.AKBarcode = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    /* ---------------------------------------------------------- tabel EAN/UPC */
    // Setiap digit = 7 modul (1 = garis hitam).
    const L = [
        '0001101', '0011001', '0010011', '0111101', '0100011',
        '0110001', '0101111', '0111011', '0110111', '0001011'
    ];
    const G = [
        '0100111', '0110011', '0011011', '0100001', '0011101',
        '0111001', '0000101', '0010001', '0001001', '0010111'
    ];
    const R = [
        '1110010', '1100110', '1101100', '1000010', '1011100',
        '1001110', '1010000', '1000100', '1001000', '1110100'
    ];
    // Digit pertama EAN-13 ditentukan pola paritas 6 digit kiri.
    const PARITY = [
        'LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
        'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'
    ];

    /* ------------------------------------------------- Code 128 (lebar modul) */
    const CODE128 = [
        '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312',
        '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
        '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131',
        '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
        '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
        '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
        '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321',
        '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
        '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
        '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
        '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112',
        '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
        '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412',
        '211214', '211232', '2331112'
    ];
    const CODE128_START_A = 103;
    const CODE128_START_B = 104;
    const CODE128_START_C = 105;
    const CODE128_STOP = 106;

    /* ------------------------------------------------ Code 39 (9 elemen/char) */
    const CODE39_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. *$/+%';
    const CODE39_ENCODINGS = [
        0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064,
        0x109, 0x049, 0x148, 0x019, 0x118, 0x058, 0x00D, 0x10C, 0x04C, 0x01C,
        0x103, 0x043, 0x142, 0x013, 0x112, 0x052, 0x007, 0x106, 0x046, 0x016,
        0x181, 0x0C1, 0x1C0, 0x091, 0x190, 0x0D0, 0x085, 0x184, 0x0C4,
        0x0A8, 0x0A2, 0x08A, 0x02A
    ];

    /* ------------------------------------------------------------- utilitas */
    function bitsFromString(s) {
        const out = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) === 49 ? 1 : 0;
        return out;
    }

    /** Bagi baris biner menjadi deret garis/spasi (run-length). */
    function runsOf(bits) {
        const runs = [];
        if (!bits || bits.length === 0) return runs;
        let value = bits[0] ? 1 : 0;
        let start = 0;
        for (let i = 1; i <= bits.length; i++) {
            const v = i < bits.length ? (bits[i] ? 1 : 0) : -1;
            if (v !== value) {
                runs.push({ v: value, start: start, len: i - start });
                start = i;
                value = v;
            }
        }
        return runs;
    }

    /** Sampling `count` modul mulai dari `start` dengan lebar modul `moduleWidth`. */
    function sampleModules(bits, start, moduleWidth, count) {
        const out = new Uint8Array(count);
        for (let i = 0; i < count; i++) {
            const x0 = start + i * moduleWidth;
            const x1 = x0 + moduleWidth;
            // ambil bagian tengah modul agar tidak kena tepi yang kabur
            let a = Math.round(x0 + moduleWidth * 0.25);
            let b = Math.round(x1 - moduleWidth * 0.25);
            if (b <= a) b = a + 1;
            let dark = 0, total = 0;
            for (let x = a; x < b; x++) {
                if (x < 0 || x >= bits.length) continue;
                total++;
                if (bits[x]) dark++;
            }
            out[i] = total > 0 && dark * 2 >= total ? 1 : 0;
        }
        return out;
    }

    function sliceBits(bits, from, len) {
        const out = new Uint8Array(len);
        for (let i = 0; i < len; i++) out[i] = (from + i < bits.length ? bits[from + i] : 0);
        return out;
    }

    function matchDigit(pattern, tables, types) {
        for (let t = 0; t < tables.length; t++) {
            const table = tables[t];
            for (let d = 0; d < 10; d++) {
                const code = table[d];
                let ok = true;
                for (let i = 0; i < 7; i++) {
                    if ((code.charCodeAt(i) === 49 ? 1 : 0) !== pattern[i]) { ok = false; break; }
                }
                if (ok) return { digit: d, type: types[t] };
            }
        }
        return null;
    }

    /** Cek digit verifikasi EAN/UPC (otomatis untuk panjang 8 dan 13). */
    function eanChecksumOk(digits) {
        let sum = 0;
        for (let i = digits.length - 2, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) {
            sum += Number(digits[i]) * w;
        }
        return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
    }

    /* -------------------------------------------------------------- EAN/UPC */
    // Paritas UPC-E → (nomor sistem, digit ke-7). E = paritas genap (G), O = ganjil (L).
    const UPCE_PARITY_0 = ['EEEOOO', 'EEOEOO', 'EEOOEO', 'EEOOOE', 'EOEEOO',
        'EOOEEO', 'EOOOEE', 'EOEOEO', 'EOEOOE', 'EOOEOE'];
    const UPCE_PARITY_1 = ['OOOEEE', 'OOEOEE', 'OOEEOE', 'OOEEEO', 'OEOOEE',
        'OEEOOE', 'OEEEOO', 'OEOEOE', 'OEOEEO', 'OEEOEO'];

    /**
     * Kembangkan UPC-E (6 digit + paritas) menjadi EAN-13 (diawali 0) supaya
     * satu produk tidak tersimpan dua kali (UPC-A 12 digit ≡ EAN-13 13 digit).
     * Paritas = nomor sistem (0/1) + digit cek, sesuai standar GS1.
     */
    function expandUpcE(six, parity) {
        if (!/^\d{6}$/.test(six)) return null;
        let ns;
        let check;
        const p0 = UPCE_PARITY_0.indexOf(parity);
        const p1 = UPCE_PARITY_1.indexOf(parity);
        if (p0 >= 0) { ns = 0; check = p0; } else if (p1 >= 0) { ns = 1; check = p1; } else return null;
        const d = six.split('');
        const last = Number(d[5]);
        let upc11;
        if (last <= 2) upc11 = String(ns) + d[0] + d[1] + d[5] + '0000' + d[2] + d[3] + d[4];
        else if (last === 3) upc11 = String(ns) + d[0] + d[1] + d[2] + '00000' + d[3] + d[4];
        else if (last === 4) upc11 = String(ns) + d[0] + d[1] + d[2] + d[3] + '00000' + d[4];
        else upc11 = String(ns) + d[0] + d[1] + d[2] + d[3] + d[4] + '0000' + d[5];
        if (upc11.length !== 11) return null;
        let sum = 0;
        for (let i = 0; i < 11; i++) sum += Number(upc11[10 - i]) * (i % 2 === 0 ? 3 : 1);
        if ((10 - (sum % 10)) % 10 !== check) return null;   // paritas harus cocok dengan cek
        return '0' + upc11 + check;                           // EAN-13 (13 digit)
    }

    /** UPC-E: 51 modul (awal 101, 6 digit berparitas, akhir 010101). */
    function decodeUpcEAt(bits, start, m) {
        const N = 51;
        if (!(m >= 0.7)) return null;
        if (start < 0 || start + N * m > bits.length + 1) return null;
        const mod = sampleModules(bits, start, m, N);
        if (!(mod[0] === 1 && mod[1] === 0 && mod[2] === 1)) return null;
        const endAt = N - 6;
        for (let k = 0; k < 6; k++) {
            if (mod[endAt + k] !== (k % 2 === 0 ? 0 : 1)) return null;
        }
        let six = '';
        let parity = '';
        for (let k = 0; k < 6; k++) {
            const pat = mod.subarray(3 + k * 7, 3 + k * 7 + 7);
            const hit = matchDigit(pat, [L, G], ['L', 'G']);
            if (!hit) return null;
            six += hit.digit;
            parity += hit.type === 'G' ? 'E' : 'O';   // G = paritas genap (E)
        }
        return expandUpcE(six, parity);
    }

    /**
     * Mencoba membaca EAN-13 (95 modul) atau EAN-8/UPC-E (67 modul) dari
     * `bits` mulai posisi `start` dengan lebar modul `m`.
     */
    function decodeEanAt(bits, start, m, totalModules) {
        if (!(m >= 0.7)) return null;
        if (start < 0 || start + totalModules * m > bits.length + 1) return null;
        const mod = sampleModules(bits, start, m, totalModules);
        const is13 = totalModules === 95;

        // guard awal 101 dan guard tengah/paling akhir
        if (!(mod[0] === 1 && mod[1] === 0 && mod[2] === 1)) return null;
        const midAt = is13 ? 45 : 31;
        if (!(mod[midAt] === 0 && mod[midAt + 1] === 1 && mod[midAt + 2] === 0
            && mod[midAt + 3] === 1 && mod[midAt + 4] === 0)) return null;
        const endAt = totalModules - 3;
        if (!(mod[endAt] === 1 && mod[endAt + 1] === 0 && mod[endAt + 2] === 1)) return null;

        const leftCount = is13 ? 6 : 4;
        const rightCount = is13 ? 6 : 4;
        let left = '';
        let parity = '';
        for (let k = 0; k < leftCount; k++) {
            const pat = mod.subarray(3 + k * 7, 3 + k * 7 + 7);
            const hit = matchDigit(pat, [L, G], ['L', 'G']);
            if (!hit) return null;
            left += hit.digit;
            parity += hit.type;
        }
        let right = '';
        for (let k = 0; k < rightCount; k++) {
            const at = (is13 ? 50 : 36) + k * 7;
            const pat = mod.subarray(at, at + 7);
            const hit = matchDigit(pat, [R], ['R']);
            if (!hit) return null;
            right += hit.digit;
        }

        let digits;
        if (is13) {
            const first = PARITY.indexOf(parity);
            if (first < 0) return null;
            digits = String(first) + left + right;
        } else {
            if (parity !== 'LLLL') return null;
            digits = left + right;                      // EAN-8
        }
        if (digits.length !== (is13 ? 13 : 8)) return null;
        return eanChecksumOk(digits) ? digits : null;
    }

    /** Cari posisi & lebar modul lalu baca EAN dari sebuah baris biner. */
    function tryEan(bits, runs) {
        const totalOptions = [95, 67];
        for (let i = 0; i + 2 < runs.length; i++) {
            const r0 = runs[i], r1 = runs[i + 1], r2 = runs[i + 2];
            if (r0.v !== 1 || r1.v !== 0 || r2.v !== 1) continue;
            const avg = (r0.len + r1.len + r2.len) / 3;
            if (avg < 0.9) continue;
            if (Math.min(r0.len, r1.len, r2.len) / avg < 0.45) continue;
            if (Math.max(r0.len, r1.len, r2.len) / avg > 1.9) continue;

            for (const total of totalOptions) {
                for (const adj of [1, 1.015, 0.985, 1.03, 0.97, 1.05, 0.95, 1.08, 0.92]) {
                    const digits = decodeEanAt(bits, r0.start, avg * adj, total);
                    if (digits) return digits;
                }
                // perbaikan lebar modul memakai guard akhir yang benar-benar ada
                const guess = r0.start + total * avg;
                for (let j = i + 3; j + 2 < runs.length; j++) {
                    const e0 = runs[j], e1 = runs[j + 1], e2 = runs[j + 2];
                    if (e0.v !== 1 || e1.v !== 0 || e2.v !== 1) continue;
                    const endPos = e2.start + e2.len;
                    const span = endPos - r0.start;
                    if (span <= 0) continue;
                    const m = span / total;
                    if (m < 0.7 || Math.abs(m - avg) / avg > 0.35) continue;
                    const digits = decodeEanAt(bits, r0.start, m, total);
                    if (digits) return digits;
                }
            }
        }
        return null;
    }

    /** Cari posisi & lebar modul lalu baca UPC-E. */
    function tryUpcE(bits, runs) {
        for (let i = 0; i + 2 < runs.length; i++) {
            const r0 = runs[i], r1 = runs[i + 1], r2 = runs[i + 2];
            if (r0.v !== 1 || r1.v !== 0 || r2.v !== 1) continue;
            const avg = (r0.len + r1.len + r2.len) / 3;
            if (avg < 0.9) continue;
            if (Math.min(r0.len, r1.len, r2.len) / avg < 0.45) continue;
            if (Math.max(r0.len, r1.len, r2.len) / avg > 1.9) continue;
            for (const adj of [1, 1.015, 0.985, 1.03, 0.97, 1.05, 0.95]) {
                const hit = decodeUpcEAt(bits, r0.start, avg * adj);
                if (hit) return hit;
            }
        }
        return null;
    }

    /* ------------------------------------------------------------ Code 128 */
    function normalizeWidths(runs, from, count, totalModules) {
        let sum = 0;
        for (let i = 0; i < count; i++) sum += runs[from + i].len;
        if (sum <= 0) return null;
        const unit = sum / totalModules;
        if (unit < 0.6) return null;
        const out = [];
        for (let i = 0; i < count; i++) out.push(runs[from + i].len / unit);
        return out;
    }

    function code128Value(widths) {
        let best = -1;
        let bestScore = Infinity;
        for (let v = 0; v <= CODE128_STOP; v++) {
            const pattern = CODE128[v];
            if (pattern.length !== widths.length) continue;
            let score = 0;
            for (let i = 0; i < widths.length; i++) {
                score += Math.abs(widths[i] - Number(pattern[i]));
            }
            if (score < bestScore) { bestScore = score; best = v; }
        }
        // toleransi: total selisih < 2.2 modul
        return bestScore <= 2.2 ? best : -1;
    }

    function tryCode128(bits, runs) {
        for (let i = 0; i + 6 < runs.length; i++) {
            if (runs[i].v !== 1) continue;
            const head = normalizeWidths(runs, i, 6, 11);
            if (!head) continue;
            const startVal = code128Value(head);
            if (startVal !== CODE128_START_A && startVal !== CODE128_START_B && startVal !== CODE128_START_C) continue;

            const values = [startVal];
            let j = i + 6;
            while (j + 6 <= runs.length) {
                const widths = normalizeWidths(runs, j, 6, 11);
                if (!widths) break;
                const val = code128Value(widths);
                if (val < 0 || val === CODE128_STOP) break;
                values.push(val);
                j += 6;
                if (values.length > 80) break;
            }
            if (values.length < 3) continue;

            // Coba beberapa pemotongan: pola STOP (7 elemen) bisa terbaca sebagai
            // satu simbol tambahan, jadi checksum diuji untuk 1-3 nilai terakhir.
            let done = false;
            for (let cut = 0; cut <= 2 && !done; cut++) {
                const idx = values.length - 1 - cut;
                if (idx < 2) break;
                const checksum = values[idx];
                const body = values.slice(0, idx);
                let sum = body[0];
                for (let k = 1; k < body.length; k++) sum += body[k] * k;
                if (sum % 103 !== checksum) continue;
                const text = code128Text(body);
                if (text) return text;
                done = true;
            }
        }
        return null;
    }

    function code128Text(values) {
        const start = values[0];
        let mode = start === CODE128_START_A ? 'A' : start === CODE128_START_B ? 'B' : 'C';
        let out = '';
        for (let i = 1; i < values.length; i++) {
            const v = values[i];
            if (mode === 'C') {
                if (v === 100) { mode = 'B'; continue; }
                if (v === 101) { mode = 'A'; continue; }
                if (v > 99) continue;
                out += String(v).padStart(2, '0');
                continue;
            }
            if (v === 99) { mode = 'C'; continue; }
            if (mode === 'A' && v === 100) { mode = 'B'; continue; }
            if (mode === 'B' && v === 101) { mode = 'A'; continue; }
            // Mode A: nilai 0-63 -> karakter ASCII 32-95; mode B: 0-95 -> ASCII 32-127
            if (mode === 'A' && v < 64) out += String.fromCharCode(v + 32);
            else if (mode === 'B' && v >= 0 && v <= 95) out += String.fromCharCode(v + 32);
        }
        out = out.replace(/\s+$/, '');
        return out.length ? out : null;
    }

    /* ------------------------------------------------------------- Code 39 */
    function tryCode39(bits, runs) {
        for (let i = 0; i + 9 < runs.length; i++) {
            if (runs[i].v !== 1) continue;
            let j = i;
            let text = '';
            let guard = 0;
            while (j + 9 <= runs.length && guard++ < 60) {
                let maxLen = 0;
                let minLen = Infinity;
                let sum = 0;
                for (let k = 0; k < 9; k++) {
                    const len = runs[j + k].len;
                    maxLen = Math.max(maxLen, len);
                    minLen = Math.min(minLen, len);
                    sum += len;
                }
                if (minLen <= 0 || maxLen / minLen < 1.4) break;
                const threshold = maxLen * 0.6;
                let pattern = 0;
                let wide = 0;
                for (let k = 0; k < 9; k++) {
                    if (runs[j + k].len > threshold) {
                        pattern |= 1 << (8 - k);
                        wide++;
                    }
                }
                if (wide !== 3) break;
                const idx = CODE39_ENCODINGS.indexOf(pattern);
                if (idx < 0) break;
                const ch = CODE39_ALPHABET[idx];
                j += 9;
                if (j < runs.length && runs[j].v === 0) j++;   // spasi antar karakter
                if (ch === '*') continue;
                text += ch;
                if (text.length > 40) break;
            }
            if (text.length >= 3) return text;
        }
        return null;
    }

    /* ------------------------------------------------------------- ITF 2 of 5 */
    // Setiap digit ITF = 5 elemen (2 lebar, 3 sempit). Digit genap memakai batang,
    // digit ganjil memakai celah, saling menyelang (interleaved).
    const ITF_DIGITS = [
        [1, 1, 2, 2, 1], [2, 1, 1, 1, 2], [1, 2, 1, 1, 2], [2, 2, 1, 1, 1], [1, 1, 2, 1, 2],
        [2, 1, 2, 1, 1], [1, 2, 2, 1, 1], [1, 1, 1, 2, 2], [2, 1, 1, 2, 1], [1, 2, 1, 2, 1]
    ];

    function itfDigit(widths) {
        let wide = 0;
        for (const w of widths) if (w > 1.7) wide++;
        if (wide !== 2) return -1;
        for (let d = 0; d < 10; d++) {
            const pat = ITF_DIGITS[d];
            let ok = true;
            for (let i = 0; i < 5; i++) {
                const expectWide = pat[i] === 2;
                const isWide = widths[i] > 1.7;
                if (expectWide !== isWide) { ok = false; break; }
            }
            if (ok) return d;
        }
        return -1;
    }

    function tryItf(bits, runs) {
        for (let i = 0; i + 4 < runs.length; i++) {
            // awal ITF: batang-celah-batang-celah sempit (± sama)
            const a = runs[i], b = runs[i + 1], c = runs[i + 2], d = runs[i + 3];
            if (a.v !== 1 || b.v !== 0 || c.v !== 1 || d.v !== 0) continue;
            const avg = (a.len + b.len + c.len + d.len) / 4;
            if (avg < 0.8) continue;
            if (Math.max(a.len, b.len, c.len, d.len) / avg > 1.6) continue;
            if (Math.min(a.len, b.len, c.len, d.len) / avg < 0.6) continue;

            let digits = '';
            let j = i + 4;
            while (j + 9 < runs.length) {
                const group = [];
                for (let k = 0; k < 10; k++) group.push(runs[j + k]);
                let narrowSum = 0;
                let narrowCount = 0;
                for (const g of group) {
                    if (g.len / avg < 1.7) { narrowSum += g.len; narrowCount++; }
                }
                if (narrowCount < 6) break;
                const unit = narrowSum / narrowCount;
                if (unit < 0.6) break;
                const bars = [0, 2, 4, 6, 8].map(k => group[k].len / unit);
                const spaces = [1, 3, 5, 7, 9].map(k => group[k].len / unit);
                if (bars.some(w => w > 3.4) || spaces.some(w => w > 3.4)) break;
                const d1 = itfDigit(bars);
                const d2 = itfDigit(spaces);
                if (d1 < 0 || d2 < 0) break;
                digits += String(d1) + String(d2);
                j += 10;
            }
            // pola akhir: batang lebar, celah sempit, batang sempit
            let ended = false;
            if (j + 2 < runs.length) {
                const e0 = runs[j], e1 = runs[j + 1], e2 = runs[j + 2];
                ended = e0.v === 1 && e0.len / avg > 1.7 && e1.v === 0 && e1.len / avg < 1.4
                    && e2.v === 1 && e2.len / avg < 1.4;
            } else if (j >= runs.length - 1) {
                ended = true;                            // gambar terpotong di akhir
            }
            if (ended && digits.length >= 4 && digits.length % 2 === 0) return digits;
            // minimal 4 digit (2 pasang) dan panjang genap
            if (digits.length >= 4 && digits.length % 2 === 0) return digits;
        }
        return null;
    }

    /* --------------------------------------------------------- pembacaan baris */
    /** Baca satu baris biner (1 = hitam). */
    function decodeLine(bits) {
        if (!bits || bits.length < 30) return null;
        const runs = runsOf(bits);
        if (runs.length < 20) return null;
        let hit = tryEan(bits, runs);
        if (hit) return hit;
        hit = tryUpcE(bits, runs);
        if (hit) return hit;
        hit = tryCode128(bits, runs);
        if (hit) return hit;
        hit = tryCode39(bits, runs);
        if (hit) return hit;
        return tryItf(bits, runs);
    }

    /** Binarisasi adaptif satu baris grayscale (tahan bayangan/kilau). */
    function binarizeLine(gray, from, len, stride) {
        const lum = new Uint8Array(len);
        let min = 255, max = 0;
        for (let i = 0; i < len; i++) {
            const v = gray[from + i * stride];
            lum[i] = v;
            if (v < min) min = v;
            if (v > max) max = v;
        }
        if (max - min < 32) return null;              // kontras terlalu rendah
        const bits = new Uint8Array(len);
        const radius = 24;
        for (let i = 0; i < len; i++) {
            const a = Math.max(0, i - radius);
            const b = Math.min(len, i + radius + 1);
            let lo = 255, hi = 0;
            for (let k = a; k < b; k++) {
                const v = lum[k];
                if (v < lo) lo = v;
                if (v > hi) hi = v;
            }
            const threshold = (lo + hi) / 2;
            bits[i] = lum[i] < threshold ? 1 : 0;
        }
        return bits;
    }

    function grayscale(image) {
        const { data } = image;
        const n = data.length / 4;
        const gray = new Uint8Array(n);
        for (let i = 0, p = 0; i < n; i++, p += 4) {
            // luma (0-255)
            gray[i] = (data[p] * 77 + data[p + 1] * 151 + data[p + 2] * 28) >> 8;
        }
        return gray;
    }

    /**
     * Baca barcode 1D dari ImageData.
     * @param {{data: Uint8ClampedArray|Uint8Array, width: number, height: number}} image
     * @returns {string|null}
     */
    function decode(image) {
        if (!image || !image.data || !image.width || !image.height) return null;
        const { width, height } = image;
        const gray = grayscale(image);

        // Kode yang sama harus terbaca di beberapa baris/kolom sebelum dipercaya.
        // Ini mencegah "kode palsu" dari tekstur/noise gambar yang kebetulan
        // membentuk pola barcode yang lolos checksum.
        const votes = Object.create(null);
        const addVote = (code) => {
            if (!code) return null;
            votes[code] = (votes[code] || 0) + 1;
            return votes[code] >= 2 ? code : null;
        };

        // 1) baris horizontal (barcode tegak normal)
        const rows = 30;
        for (let r = 1; r <= rows; r++) {
            const y = Math.round((height * r) / (rows + 1));
            const bits = binarizeLine(gray, y * width, width, 1);
            if (!bits) continue;
            const hit = addVote(decodeLine(bits)) || addVote(decodeLine(bits.slice().reverse()));
            if (hit) return hit;
        }

        // 2) kolom vertikal (pengguna memegang HP miring 90°)
        const cols = 20;
        for (let c = 1; c <= cols; c++) {
            const x = Math.round((width * c) / (cols + 1));
            const bits = binarizeLine(gray, x, height, width);
            if (!bits) continue;
            const hit = addVote(decodeLine(bits)) || addVote(decodeLine(bits.slice().reverse()));
            if (hit) return hit;
        }
        return null;
    }

    return {
        decode: decode,
        decodeLine: function (bits) {
            if (typeof bits === 'string') return decodeLine(bitsFromString(bits));
            return decodeLine(bits);
        },
        // dipakai unit test
        _internal: {
            runsOf: runsOf,
            sampleModules: sampleModules,
            eanChecksumOk: eanChecksumOk,
            binarizeLine: binarizeLine,
            decodeEanAt: decodeEanAt,
            code128Value: code128Value,
            tryItf: tryItf,
            decodeUpcEAt: decodeUpcEAt,
            expandUpcE: expandUpcE,
            tables: { L: L, G: G, R: R, PARITY: PARITY, CODE128: CODE128 }
        }
    };
});
