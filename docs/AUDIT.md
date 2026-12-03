# Audit teknis AmanahKu — temuan & perbaikan paling berharga

Tanggal audit: 2026-12-03 · Basis: branch `main` @ `8129850` (versi 1.6) → hasil kerja di
branch `arena/a7da8f06-apk-harian` (versi 1.7).

Daftar di bawah **hanya berisi hal yang benar-benar ditemukan di kode**, dengan bukti
(nama berkas/fungsi) dan status. Yang belum dikerjakan ditandai **TERBUKA** — tidak
diklaim selesai.

---

## A. Bug & celah keamanan (P0)

### A1. Login hanya "pilih nama", tanpa password — siapa pun bisa menjadi Operator
* **Bukti:** `www-src/market.js` lama — `AK_USERS` hardcoded `Devan/Syandi/Syarif`,
  `akPickUser(id)` menyimpan `store.market.user = id` di `localStorage`.
* **Dampak:** akses penuh ke peran Operator (menerima scan, melihat semua data) hanya
  dengan mengetuk nama. Tidak ada autentikasi sama sekali.
* **Perbaikan:** login username+password, hash PBKDF2-HMAC-SHA256 40.000 iterasi + salt
  16 byte (`shared/ak-crypto.js`), sesi token 32 byte per perangkat, pembatasan 3 percobaan
  gagal per username+IP, password sementara wajib diganti.
* **Verifikasi:** `scripts/test-server.js` — "Password & PIN tersimpan sebagai hash PBKDF2",
  "Login password salah ditolak, 3 kali gagal berikutnya dibatasi (429)",
  "Reset password: sesi lama dicabut…". **Selesai.**

### A2. Validasi peran hanya di tampilan, bukan di server
* **Bukti:** modul lama memutuskan `akIsOperator()` di klien saja; tidak ada backend.
* **Dampak:** siapa pun yang tahu endpoint bisa melakukan aksi Operator.
* **Perbaikan:** `requireAuth()`/`requireRole()` di `shared/ak-core.js`; setiap rute
  memeriksa peran (OWNER=3, OPERATOR=2, SCANNER=1). Operator tidak bisa membuat
  Operator/Owner baru; hanya Owner yang bisa mengubah peran.
* **Verifikasi:** test "Operator hanya boleh membuat SCANNER (OPERATOR ditolak)",
  "Scanner tidak bisa membuat akun, mengubah barang, atau membuka aktivitas",
  "Owner tidak bisa dihapus atau diturunkan oleh Operator". **Selesai.**

### A3. "Sinkronisasi" memakai server publik `ntfy.sh` — tidak ada isolasi & mudah disusupi
* **Bukti:** `akSyncUrl()`/`akTransport()` lama → `https://ntfy.sh/<room>`; nama ruang
  (`amanahku-3sahabat-9x7k`) adalah satu-satunya rahasia, tertulis di kode.
* **Dampak:** siapa pun yang membaca APK bisa berlangganan room itu (melihat semua kode
  barang & chat), menyuntikkan event palsu (`{type:'order',...}` diterima apa adanya),
  serta tidak jalan tanpa internet.
* **Perbaikan:** server lokal sendiri (HTTP+WebSocket+SQLite) dengan token sesi, kewajiban
  undangan, PIN ruang, dan isolasi `workspace_id` pada setiap query. Tidak ada lagi
  koneksi ke layanan pihak ketiga.
* **Verifikasi:** test "Data workspace lain tidak terlihat (isolasi antar-workspace)",
  "PIN ruang salah menolak pairing", "Tanpa undangan valid tidak bisa masuk workspace",
  serta pemeriksaan HTML: `assert(!/https?:\/\/ntfy\.sh/.test(html))`. **Selesai.**

### A4. Semua data toko ada di `localStorage` — mudah diubah, hilang, tidak sinkron
* **Bukti:** `store.market` (products/orders/chats) + `saveStore()` di `index.html`.
* **Dampak:** data tidak valid bisa ditulis dari console; "hapus data aplikasi" menghapus
  riwayat; dua HP tidak pernah benar-benar berbagi data (hanya saling kirim event).
* **Perbaikan:** tabel SQLite di server (`items`, `stock_log`, `scans`, `messages`, …),
  validasi di server, dan klien hanya cache tampilan.
* **Verifikasi:** test "Chat tersimpan di SQLite (bukan localStorage klien)". **Selesai.**
  Data lama tetap dipertahankan dan bisa diimpor (`akImporProdukLama()`).

### A5. Tidak ada model stok; "produk" hanya kode + nama + harga
* **Bukti:** `akSimpanProduk(kode, nama, harga)`.
* **Dampak:** permintaan inti (stok, harga beli/jual, riwayat perubahan, cegah duplikat)
  tidak mungkin dipenuhi.
* **Perbaikan:** skema `items(stock, buy_price, sell_price, category, photo)` +
  `stock_log(delta, before, after, reason, actor)`; perubahan stok dibungkus
  `BEGIN IMMEDIATE`/`COMMIT`; scan **tidak pernah** menyentuh stok.
* **Verifikasi:** test "Perubahan stok +5 / -3 tercatat; stok negatif ditolak",
  "Scan ulang TIDAK mengubah stok (tetap 12)". **Selesai.**

### A6. Barcode ganda bisa masuk (tidak ada unique constraint)
* **Perbaikan:** `CREATE UNIQUE INDEX ux_items_barcode ON items(workspace_id, barcode)
  WHERE deleted_at IS NULL` + pengecekan eksplisit → HTTP 409 `duplicate_barcode`.
* **Verifikasi:** test "Barcode duplikat ditolak (409)" dan uji UI "Barcode duplikat
  ditolak dan pesannya tampil di form". **Selesai.**

### A7. Polling 6 detik ke internet (boros baterai, gagal total saat offline)
* **Bukti:** `setInterval(akPoll, 6000)` + `fetch` ke ntfy.
* **Perbaikan:** WebSocket dengan ping 20 dtk, sambung ulang eksponensial (1–30 dtk),
  indikator status, dan antrean idempoten (`clientId`) yang dikirim otomatis saat pulih.
* **Verifikasi:** test "Antrean offline (batch) idempoten", uji UI "Antrean offline: scan
  saat server putus tersimpan lalu terkirim otomatis". **Selesai.**

### A8. Foto barang base64 tanpa batas ukuran
* **Perbaikan:** kompresi ke maksimal 480 px + JPEG 0,7 di klien; server memotong
  payload 400 KB; batas body HTTP 12 MB.
* **Status:** **Selesai** (batas ada, tetapi belum ada uji ukuran besar — lihat C7).

---

## B. Kode berisiko (P1)

### B1. Satu skrip HTML monolit (5.400 baris) tanpa modularisasi
* **Bukti:** `www-src/index.html` berisi semua fitur + logika toko ditempel lewat
  `/*__MARKET__*/`.
* **Perbaikan (sebagian):** fitur Tim dipisah ke `shared/ak-core.js`, `shared/ak-crypto.js`,
  `www-src/ak-client.js`, `www-src/ak-host.js`, `www-src/qrgen.js`, `www-src/market.js`,
  `www-src/team-views.html`, dan digabung oleh `scripts/prepare-web.js`.
* **Sisa (TERBUKA):** fitur keuangan/agenda/PKL masih di dalam `index.html`.

### B2. `escape()` / `unescape()` (deprecated) dipakai untuk UTF-8
* **Bukti:** `www-src/qrgen.js` (`utf8Bytes`, `dataUrl`).
* **Risiko:** bisa dihapus dari browser masa depan; di lingkungan ketat bisa error.
* **Status:** **TERBUKA** — berfungsi di semua WebView/Node saat ini dan sudah diuji dengan
  decoder jsQR, tetapi sebaiknya diganti `TextEncoder` + base64 manual.

### B3. Server HTTP tanpa TLS di LAN
* **Risiko:** penyadapan pasif di Wi-Fi publik; token sesi bisa dibaca.
* **Mitigasi sekarang:** dokumentasi tegas (pakai hotspot/Wi-Fi pribadi), token 30 hari,
  pencabutan perangkat/sesi, PIN dapat dirotasi. **TERBUKA** untuk TLS (butuh sertifikat
  lokal + `network_security_config` + trust anchor di HP Scanner).

### B4. Inti server hidup di WebView (bukan proses native penuh)
* **Konsekuensi:** server hanya hidup selama aplikasi Operator masih di memori; kalau
  proses dimatikan sistem, HP Scanner menerima "server tidak ditemukan" sampai aplikasi
  dibuka lagi. WebSocket menyambung ulang otomatis.
* **Status:** **diketahui & didokumentasikan** (`docs/TIM-LOKAL.md` §9). Alternatif jangka
  panjang: memindahkan inti ke Java + `ForegroundService`, atau membungkus Node dengan
  `nodejs-mobile` (menambah ±20 MB APK).

### B5. `usesCleartextTraffic` diaktifkan untuk seluruh aplikasi
* **Bukti:** `scripts/apply-native.py` menambahkan atribut itu agar HTTP LAN tidak
  diblokir Android 9+.
* **Risiko:** aplikasi boleh memanggil HTTP ke mana pun (bukan hanya LAN).
* **Status:** **TERBUKA** — sebaiknya diganti `network_security_config` yang hanya
  mengizinkan cleartext untuk `192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12`, `127.0.0.1`.

### B6. `addJavascriptInterface` pada WebView
* **Risiko:** bila WebView pernah memuat halaman luar, antarmuka native terbuka untuk
  halaman itu. Aplikasi ini hanya memuat aset lokal (`https://localhost`), tidak ada
  navigasi eksternal, dan tidak memakai `setAllowUniversalAccessFromFileURLs`.
* **Status:** dapat diterima untuk sekarang; **TERBUKA** untuk memperketat
  `WebViewClient.shouldOverrideUrlLoading` agar hanya `localhost` yang diizinkan.

### B7. Versi aplikasi tidak naik pada rilis sebelumnya
* **Bukti:** `versionCode 7` / `versionName 1.6` tidak berubah sejak lama, padahal APK
  di-publish ulang.
* **Perbaikan:** `versionCode 8` / `versionName 1.7` + pemeriksaan CI membaca `aapt dump badging`.

### B8. Parser HTTP/WebSocket buatan sendiri (native)
* **Risiko:** kesalahan parsing = server bisa crash/di-bypass.
* **Mitigasi:** batas header 32 KB, body 12 MB, frame 8 MB, hanya `GET/POST/PATCH/DELETE/
  OPTIONS`, respons selalu `Connection: close`, dan seluruh aturan bisnis tetap di inti
  JS yang sudah diuji.
* **Status:** **TERBUKA** untuk fuzz test (lihat C6).

---

## C. Pengujian yang hilang (P1)

| # | Yang hilang sebelum 1.7 | Sekarang |
|---|---|---|
| C1 | Tidak ada uji otorisasi per peran | **Ada** — 6 test di `scripts/test-server.js` |
| C2 | Tidak ada uji isolasi antar-workspace | **Ada** — workspace kedua disuntik langsung ke DB lalu dibuktikan tidak terlihat |
| C3 | Tidak ada uji konkurensi (2 scanner bersamaan) | **Ada** — 20 scan paralel dari 2 akun, 20 event realtime diterima lengkap |
| C4 | Tidak ada uji chat (read receipt, anggota non-ruang) | **Ada** — "Status dibaca", "Anggota di luar ruang chat ditolak (403)" |
| C5 | Tidak ada uji cadangan/pemulihan | **Ada** — ekspor → hapus barang → pulihkan → stok kembali 14 |
| C6 | Tidak ada uji UI ujung-ke-ujung (HTML + server nyata) | **Ada** — 17 pemeriksaan baru di `scripts/test-web.js` dengan server Node sungguhan dan 2 halaman jsdom (Operator + Scanner) |
| C7 | **Masih hilang:** uji ukuran/DoS (body 12 MB, 1.000 frame/detik), fuzz parser HTTP/WS native, uji 10+ perangkat | **TERBUKA** |
| C8 | **Masih hilang:** unit test Java untuk `AkServer`/`AkFrames`/`AkNet`/`AkDb` (butuh Robolectric + JDK lokal) | **TERBUKA** — CI hanya mengompilasi & menjalankan unit test alarm yang sudah ada |
| C9 | **Masih hilang:** uji bahwa adapter SQLite Android memberi hasil identik dengan `node:sqlite` (tipe angka vs teks) | **TERBUKA** — risiko nyata, sebaiknya dibuat perbandingan otomatis di perangkat |
| C10 | CI tidak menjalankan uji server lokal | **Diperbaiki** — step `node scripts/test-server.js` ditambahkan, Node dinaikkan ke 22 (`node:sqlite`) |

---

## D. Kesenjangan dokumentasi (P2)

| # | Masalah | Perbaikan |
|---|---|---|
| D1 | README menyatakan sinkronisasi memakai kode ruang `ntfy.sh` | Diganti bagian "Tim Lokal" + tautan `docs/TIM-LOKAL.md` |
| D2 | Tidak ada penjelasan peran/izin | Matriks izin di `docs/TIM-LOKAL.md` §6 |
| D3 | Tidak ada cara menjalankan server | `docs/TIM-LOKAL.md` §3 (APK, Node, CLI `--setup/--new-pin/--status`) |
| D4 | Tidak ada panduan 3 HP (router/hotspot/pocket Wi-Fi) | `docs/TIM-LOKAL.md` §4, termasuk **AP isolation** (penyebab paling sering) |
| D5 | Tidak ada daftar pemecahan masalah | `docs/TIM-LOKAL.md` §10 |
| D6 | TESTING.md masih menyebut 3 user & ntfy | Baris 12–15 diganti + bagian "Modul Tim 1.7" ditambahkan |
| D7 | Tidak disebut kebutuhan Node 22+ (`node:sqlite`) | `engines` di `package.json`, `README`, dan CI memakai Node 22 |
| D8 | Tidak ada catatan batasan (HTTP tanpa TLS, server hidup di WebView) | `docs/TIM-LOKAL.md` §9 — ditulis apa adanya |

---

## E. Pengalaman pengembang (P2)

| # | Masalah | Perbaikan |
|---|---|---|
| E1 | Tidak ada skrip uji terpadu | `npm test` = siapkan web + uji web + uji server |
| E2 | Data uji bisa ikut ter-commit | `.gitignore`: `data/`, `*.db`, `*.db-wal`, `*.db-shm` |
| E3 | Menjalankan server untuk mencoba UI butuh langkah manual | `npm run server` (port 8787 + sajikan `www/`) |
| E4 | Tidak bisa mengompilasi Java di lingkungan tanpa JDK (sini) | CI GitHub Actions tetap memverifikasi kompilasi; disarankan JDK 17 lokal/devcontainer untuk iterasi cepat |
| E5 | Tailwind tidak memindai berkas baru | `tailwind.config.js` `content` ditambah `team-views.html`, `market.js`, `ak-client.js` |
| E6 | Tidak ada lint/format | **TERBUKA** — disarankan ESLint + Prettier + `spotless` untuk Java |
| E7 | `prepare-web` tidak memeriksa modul baru | Ditambah pemeriksaan `view-*`, `function akScanSend`, `createCore`, dan `idempoten` bundle |
| E8 | Tidak ada changelog | Riwayat ringkas ada di `README` §"Riwayat versi"; disarankan `CHANGELOG.md` terpisah |

---

## F. Ringkasan prioritas berikutnya (belum dikerjakan)

1. `network_security_config` (batasi cleartext ke subnet LAN) — B5.
2. Uji instrumen di 3 HP nyata (lihat `TESTING.md` bagian "Modul Tim 1.7").
3. Fuzz parser HTTP/WS native + uji beban 10 perangkat — C7.
4. Unit test Java `AkFrames`/`AkNet` + perbandingan adapter SQLite Android vs Node — C8/C9.
5. TLS lokal (sertifikat self-signed + pinning) bila dipakai di jaringan bersama — B3.
6. Memindahkan inti server ke Java/foreground service bila server harus hidup saat aplikasi
   ditutup — B4.
7. ESLint/Prettier/Spotless — E6.
