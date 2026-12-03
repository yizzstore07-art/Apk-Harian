# Tim Lokal AmanahKu — panduan menjalankan server & menghubungkan 3 HP

Dokumen ini menjelaskan cara memakai fitur **Login aman, Team Workspace, Toko, Scanner,
Scan Inbox, dan Chat** versi 1.7 — termasuk cara menjalankan server **tanpa VPS dan tanpa
internet**.

---

## 1. Ringkasan arsitektur

```
HP Operator (Syarif)                          HP Scanner (Devan / Syandi)
┌──────────────────────────────┐              ┌──────────────────────────┐
│ APK AmanahKu                 │              │ APK AmanahKu             │
│  ├ UI WebView (HTML)         │  Wi-Fi /     │  ├ UI WebView (HTML)     │
│  ├ Inti server (JS) ─────────┼─ hotspot ───►│  ├ Klien HTTP/WS native  │
│  ├ LocalServer.java (socket) │              │  └ Antrean saat offline  │
│  └ SQLite amanahku_team.db   │              └──────────────────────────┘
└──────────────────────────────┘
```

* **Socket HTTP + WebSocket dibuka oleh kode native Android** (`native/java/.../AkServer.java`).
  JavaScript tidak bisa membuka port jaringan sendiri di Android — karena itu server dibuka
  native, lalu isi permintaan diolah inti server JavaScript (`shared/ak-core.js`) lewat
  jembatan `window.AKServerHost` dan basis data SQLite Android (`AKNativeStore`).
* **Klien tidak pernah memakai `fetch()` ke internet.** Di APK, semua permintaan lewat
  plugin native `AkLocalServer` (HTTP + WebSocket), jadi tidak kena blokir *mixed content*
  dan tetap jalan saat internet mati.
* **Satu inti, dua tempat jalan.** Kode yang sama (`shared/ak-core.js`) dipakai oleh:
  1. server Node.js (`server/ak-server.js`) — untuk PC/kantor/Termux, dan
  2. server di dalam APK — untuk HP Operator.

---

## 2. Cara build APK

### A. Lewat GitHub Actions (paling mudah, tanpa PC)

1. Push ke branch `arena/**` atau `main` (atau jalankan workflow manual).
2. Workflow **Build APK** menjalankan: `npm ci` → `prepare-web` → `test-web` →
   `cap sync` → `apply-native` → unit test native → `assembleRelease`.
3. Unduh artefak **AmanahKu-release-apk**, atau ambil dari branch `ci-artifact`
   (`AmanahKu-release.apk` + `SHA256SUMS.txt`).

### B. Lewat komputer sendiri

```bash
# 1. Kebutuhan: Node.js 20+, JDK 17, Android SDK (platform 34, build-tools 34)
npm ci

# 2. Bangun aset web (Tailwind lokal + gabungkan modul Tim ke www/index.html)
node scripts/prepare-web.js

# 3. Uji otomatis (wajib lulus sebelum build)
node scripts/test-web.js      # 51 pemeriksaan UI/HTML/jembatan native
node scripts/test-server.js   # 47 pemeriksaan server HTTP+WS+SQLite sungguhan

# 4. Sinkronkan ke proyek Android + pasang kode native
npx cap sync android
python3 scripts/apply-native.py

# 5. Build APK release (ditandatangani keystore/release.p12 — update aman)
cd android && ./gradlew assembleRelease
# hasil: app/build/outputs/apk/release/app-release.apk
```

> APK debug dan release memakai kunci yang sama (`keystore/release.p12`),
> jadi versi baru bisa menimpa versi lama tanpa uninstall.

---

## 3. Menjalankan server

### A. Di HP Operator (mode yang diminta: tanpa VPS, tanpa internet)

1. Pasang APK di HP Operator, buka **AmanahKu → Toko**.
2. Pilih **Buat Workspace Baru** → isi nama toko, nama Anda, username, password.
3. Setelah selesai, layar menampilkan **Room ID** (mis. `AK-7XQ2P9`) dan **PIN** (6 angka).
   **Catat keduanya** — PIN hanya ditampilkan sekali (bisa dibuat ulang di
   *Pengaturan Keamanan → PIN Ruang → Buat PIN Baru*). Room ID dibuat **otomatis**,
   tidak pernah diketik.
4. Server otomatis menyala di port **8787** untuk akun **Owner**. Panel kontrolnya ada di
   **dua tempat yang sama**: **Pengaturan → Server Lokal HP Ini** dan **Toko → Workspace**.
   Isinya: label status **RUNNING/STOPPED**, tombol **START SERVER** / **STOP SERVER**,
   **port 8787**, **IP lokal otomatis** (mis. `192.168.1.5:8787`), **Room ID otomatis**,
   jumlah **HP terhubung**, tombol **QR HP Scanner**, **Cari Server**, dan
   **Periksa Server (tes koneksi)**.
5. Biarkan aplikasi tetap terbuka (boleh layar mati). Selama aplikasi ditutup total,
   server berhenti — HP lain akan menyambung ulang otomatis saat aplikasi dibuka lagi.

### B. Di komputer / laptop (opsional, untuk toko dengan PC kasir)

```bash
npm ci
node server/ak-server.js --setup syarif:Rahasia123:Syarif --www
# → tercetak Room ID, PIN, dan alamat LAN; aplikasi web juga disajikan di alamat itu
```

Menjalankan lagi (data tersimpan di `data/amanahku.db`):

```bash
node server/ak-server.js --www                 # port 8787
node server/ak-server.js --port 9000 --db /path/amanahku.db
node server/ak-server.js --new-pin             # cetak PIN ruang baru
node server/ak-server.js --status              # ringkasan server
```

`.db`, `.db-wal`, dan `.db-shm` sudah masuk `.gitignore` (jangan pernah commit data toko).

---

## 3c. Membuka dari PC / laptop lewat browser (tanpa instal)

Server di HP Operator juga menyajikan **aplikasi webnya sendiri**, jadi PC Windows atau laptop
tidak perlu memasang apa pun dan **tidak memakai database terpisah** — semua memakai data
workspace di HP Operator.

1. HP Operator: **Pengaturan → Panel Server → START**. Catat alamat **LAN**, misalnya
   `192.168.1.5:8787`.
2. PC/laptop (satu Wi-Fi/hotspot yang sama): buka **Chrome, Edge, Firefox, atau Safari** →
   ketik `http://192.168.1.5:8787`.
3. Halaman login muncul. Alamat server sudah terisi otomatis (memakai alamat halaman).
   Masuk dengan akun yang sama seperti di HP.
4. Scan, stok, chat, dan status anggota tampil **realtime** di HP maupun PC.

Catatan:

* Server mendengarkan **0.0.0.0:8787** — bukan hanya `127.0.0.1`. Kalau tidak bisa dibuka,
  periksa: HP dan PC satu jaringan, dan Windows Firewall tidak memblokir (di PC klien biasanya
  tidak perlu aturan apa pun).
* **Kamera di browser** hanya diizinkan Chrome/Edge pada `https` atau `localhost`. Lewat
  `http://IP-LAN:8787` kamera diblokir browser; gunakan **Scan dari Foto** atau **input manual**
  (kamera di APK tetap normal).
* Layar lebar otomatis memakai **sidebar**, **tabel inventaris**, dan **chat dua kolom**.
  Di HP tetap navigasi bawah seperti biasa.
* Mode server lewat PC (opsional): `node server/ak-server.js` → `http://IP-KOMPUTER:8787`.

## 4. Menghubungkan 3 HP

### A. Lewat router Wi-Fi (MikroTik, TP-Link, IndiHome, dsb.) — otomatis

1. Sambungkan **ketiga HP** ke SSID yang sama (band 2,4 GHz biasanya paling stabil).
2. Di HP Operator: **Toko → nama Anda → Server Lokal → Nyalakan** (HP Owner juga
   menyalakannya sendiri setelah login; port kosong dicari otomatis 8787 → 8790 → 8791 → 8792).
3. **Matikan "AP isolation" / "Client isolation"** di router bila ada — fitur itu
   memblokir HP saling terhubung (penyebab paling sering "server tidak ditemukan").
4. Di HP Scanner: pasang APK → buka aplikasi. **Tidak perlu mengetik alamat IP**:
   aplikasi menyiarkan pencarian (UDP 8788) setiap 7 detik, menemukan HP Operator,
   mengisi alamat server **dan Room ID** sendiri, lalu menampilkan
   *"Tersambung otomatis: http://192.168.1.5:8787 · Toko Berkah · AK-7XQ2P9"*.
   Bila ingin memilih server lain (ada 2 toko di jaringan yang sama), ketuk
   **Cari Server Otomatis** atau **Ubah** dan isi alamat manual / pindai **QR pairing**.

### B. Lewat hotspot HP Operator (tanpa router)

1. Di HP Operator: **Pengaturan Android → Hotspot Portabel → Aktifkan**.
2. Nyalakan server di APK (langkah 4.A.2). Alamat LAN biasanya `http://192.168.43.1:8787`
   (bervariasi: 192.168.137.x, 172.20.10.x pada iPhone).
3. HP Scanner menyambung ke hotspot tersebut, lalu bergabung seperti langkah 4.A.4.

### C. Pocket Wi-Fi / modem MiFi

Sama seperti router: semua HP ke SSID MiFi, lalu pakai alamat LAN HP Operator.

### D. Tanpa jaringan sama sekali (LOCAL MODE)

Tidak ada internet? Tidak masalah — semua data berjalan di LAN. Yang perlu hanya:
HP Operator menyalakan hotspot (atau router tanpa kabel internet), lalu HP Scanner
tersambung ke situ. Alamat server tetap `http://<ip-operator>:8787`.

---

## 5. Membuat akun & pairing

### Operator membuat akun Scanner (tanpa HP Scanner menyentuh server)

1. HP Operator: **Toko → Anggota → Tambah Akun Baru**.
2. Isi nama (mis. *Devan*), username (`devan`), password sementara (min. 8 karakter,
   ada huruf + angka), role **Scanner**.
3. Aplikasi menampilkan username + password sementara. Berikan ke Devan
   (boleh lewat WhatsApp atau diucapkan langsung).
4. Devan: buka APK → **Ubah alamat server** → masuk dengan username/password itu →
   diminta membuat password pribadi (password sementara tidak bisa dipakai terus).

### Undangan + QR pairing (sekali pakai)

1. **Anggota → + Buat** (di bagian Undangan) → pilih role (Operator hanya bisa
   mengundang **Scanner**; Owner bisa mengundang **Operator** juga).
2. Ketuk **QR** pada undangan → QR berisi alamat server, Room ID, PIN, dan kode undangan.
3. HP Scanner: **Masuk → Pindai QR** → kolom terisi otomatis → isi nama, username,
   password → **Gabung**.
4. Tanpa undangan sah, server **menolak** (403) — tidak ada cara masuk tanpa disetujui
   Owner/Operator. Undangan kedaluwarsa dalam 48 jam atau setelah dipakai (sekali pakai).

---

## 5a. Akun admin/Owner & Operator — dari mana?

**Tidak ada akun bawaan** (tidak ada `admin/admin`). Ini disengaja: versi lama memakai
3 nama tanpa password sehingga siapa pun bisa menjadi Operator. Akun dibuat berurutan:

| Peran | Siapa yang membuat | Di mana |
|---|---|---|
| **OWNER (admin)** | Anda sendiri, **sekali** di HP yang menjadi server | Toko → **Buat Workspace** (isian: nama toko, nama Anda, username, password min. 8 huruf+angka) |
| **OPERATOR** | Owner | **Anggota → Tambah Akun Baru** → pilih peran **Operator** → password sementara ditampilkan → berikan ke orangnya; ia wajib menggantinya saat login pertama |
| **SCANNER** | Owner atau Operator | **Anggota → Tambah Akun Baru** (peran Scanner), atau buat **undangan** lalu bagikan **QR** |

Kalau memakai server PC: `node server/ak-server.js --setup syarif:Rahasia123:Syarif`
(`username:password:Nama`) membuat workspace + akun OWNER pertama.

**Lupa password Owner?** Belum ada reset mandiri. Pilihan: (1) kalau server di PC, ganti
`pass_hash` di `data/amanahku.db` dengan hasil `AKCrypto.hashPassword('passwordbaru')`;
(2) kalau di HP dan tidak ada anggota lain yang masih bisa masuk, hapus data aplikasi
(**Setelan → Aplikasi → AmanahKu → Hapus data**) lalu buat workspace baru — catatan:
data keuangan lokal di HP itu ikut terhapus, jadi lakukan cadangan lebih dulu bila masih
bisa masuk.

## 5b. Apa saja yang otomatis (tanpa disetel)

| Hal | Otomatis? | Cara kerjanya |
|---|---|---|
| Server menyala di HP Owner | ✅ | dinyalakan setelah login Owner; port kosong dicari sendiri (8787→8792); bisa juga manual lewat **START SERVER** |
| HP Scanner menemukan server | ✅ | siaran UDP 8788 + balasan berisi port, Room ID, nama toko; diulang tiap 7 detik saat terputus |
| Alamat server terisi | ✅ | hasil penemuan langsung dipakai (tidak ada IP diketik) |
| Room ID terisi | ✅ | diambil dari balasan penemuan; PIN & kode undangan tetap manual (keamanan) |
| Sambung ulang setelah Wi-Fi putus/hp tidur | ✅ | WebSocket menyambung ulang 1→30 detik; data tertunda dikirim ulang tanpa duplikat |
| Data scan & chat saat offline | ✅ | masuk antrean di HP lalu dikirim otomatis begitu tersambung |
| Server menyala saat aplikasi dibuka lagi | ✅ | sesi tersimpan → login ulang otomatis → server ikut menyala |
| Menemukan server bila router memblokir broadcast | ❌ | ketuk **Cari Server Otomatis** sekali lagi, pindai QR, atau isi alamat manual (**Ubah**) |

## 6. Peran & izin (divalidasi di server, bukan hanya tampilan)

| Aksi | OWNER | OPERATOR | SCANNER |
|---|---|---|---|
| Melihat & mengubah barang, stok, harga | ✅ | ✅ | ❌ |
| Scan barcode & kirim ke Scan Inbox | ✅ | ✅ | ✅ |
| Melihat **semua** scan masuk | ✅ | ✅ | hanya miliknya |
| Membuat akun Scanner | ✅ | ✅ | ❌ |
| Membuat akun Operator | ✅ | ❌ | ❌ |
| Mengubah role / mengalihkan kepemilikan | ✅ | ❌ | ❌ |
| Mengundang Scanner | ✅ | ✅ | ❌ |
| Melihat undangan, perangkat semua anggota | ✅ | ✅ | perangkat sendiri |
| Chat grup & pribadi | ✅ | ✅ | ✅ |
| Ekspor / pulihkan cadangan | ✅ | ❌ | ❌ |
| Membuat PIN ruang baru | ✅ | ❌ | ❌ |

Semua aturan ini diperiksa di server (`shared/ak-core.js`); menyembunyikan tombol di UI
hanya lapisan kedua. Sudah dibuktikan di `scripts/test-server.js`
(mis. "Scanner tidak bisa membuat akun, mengubah barang...").

---

## 6b. Scanner barcode produk (semua merek)

* Format yang terbaca: **EAN-13, EAN-8, UPC-A, UPC-E, Code 128, Code 39, ITF** (plus QR
  undangan di layar Masuk — dua mode terpisah).
* **Semua barcode diterima.** Tidak ada validasi "harus barcode AmanahKu"; UPC-A/EAN-13
  dinormalkan ke 13 digit supaya satu produk tidak tersimpan dua kali.
* **Bunyi bip:** hanya saat barcode terbaca — satu *bip* pendek seperti mesin kasir
  (2,7 kHz, ±95 ms). Tidak ada nada konfirmasi/gagal/antrean; getar 22 ms ikut saat terbaca.
  Matikan/nyalakan di **Pengaturan → Bunyi saat Scan (bip)**.
* Setelah barcode terbaca, aplikasi **membuka FORM** (bukan langsung mengirim):
  barcode terisi otomatis, **nama barang wajib**, **jumlah stok wajib**, kategori & catatan
  opsional. **Tidak ada kolom harga sama sekali di sisi Scanner** — harga hanya diisi
  Operator saat menyetujui.
* Tombol **KIRIM KE OPERATOR** hanya aktif bila nama (≥ 2 karakter) dan stok (angka 0 atau
  lebih) valid; stok negatif ditolak dengan pesan.
* Barcode **belum terdaftar** → tetap diterima, masuk Scan Inbox sebagai **BARANG BARU**.
* Barcode **sudah terdaftar** → form tetap terbuka dan menampilkan data sebelumnya
  (nama, stok) sebagai pembanding; Scanner tetap harus mengisi nama & stok terbaru.
* Kiriman realtime lewat WebSocket; saat offline masuk antrean dan dikirim otomatis
  (isian form ikut tersimpan di antrean).
* Anti-dobel: kode yang sama diabaikan 2,5 detik; **Kirim Ulang Barcode Ini** di kartu hasil
  (atau pindai ulang manual) tetap diizinkan.

## 6c. Logo & branding resmi

Gambar logo dari pemilik disimpan apa adanya di `native/res/branding/amanahku-logo-source.png`
dan diolah `python3 scripts/branding.py` menjadi:
* ikon launcher 5 density (sudut membulat), ikon bulat, **adaptive foreground** 2,25x
  (logo utuh 56% kanvas — aman untuk mask bulat/squircle), dan monokrom Android 13;
* aset UI `www-src/assets/logo-amanahku-512.png` + `-256.png`;
* warna latar ikon & splash `#04170D` (senada kartu logo).

Semua pemakaian di UI memakai `object-contain` dengan tinggi tetap dan lebar `auto`, jadi
logo tidak pernah dipotong, tidak diregangkan, dan teks "AmanahKu"/"by Riff" selalu utuh.

## 7. Alur kerja Toko sehari-hari

**Scanner (Devan/Syandi)**
1. **Toko → Pindai Barcode** (kamera), **Scan dari Foto**, atau ketik nomor barcode manual.
2. Form terbuka: barcode sudah terisi, isi **nama barang** dan **jumlah stok** (wajib),
   kategori & catatan bila perlu. Tidak ada kolom harga.
3. Ketuk **KIRIM KE OPERATOR** (hanya aktif bila nama & stok valid).
4. Daftar **Kiriman Terakhir** menunjukkan status: *Menunggu Operator* → *Disetujui* (stok
   tersimpan) atau *Ditolak* beserta alasannya.
5. **Penting:** memindai ulang **tidak** mengubah stok; Operator yang menentukan penyesuaian.

**Operator (Syarif)**
1. Notifikasi + bunyi singkat setiap ada scan masuk (juga muncul di **Scan Inbox**).
2. Kartu scan menampilkan isian dari HP Scanner (nama, stok dikirim, kategori, catatan),
   nomor barcode, nama scanner, waktu, dan **data barang sebelumnya** sebagai pembanding.
3. **Setujui & Simpan**:
   * barang baru → nama, kategori, stok awal, harga beli/jual (harga opsional, milik Operator);
   * barang sudah ada → **stok lama tidak pernah ditimpa**; operator mengisi *penyesuaian*
     (+/−). Contoh: stok 12, Scanner mengirim 5, operator isi +5 → stok 17.
   * semua perubahan tercatat di riwayat stok (delta, sebelum, sesudah, alasan).
4. **Tolak** → wajib memberi alasan singkat; alasan tampil di HP Scanner, scan masuk riwayat
   *Ditolak*, dan tidak membuat/mengubah barang.
5. Stok juga masih bisa diubah lewat **Detail Barang → Ubah Stok** (tercatat siapa, kapan,
   berapa, alasannya).

---

## 8. Chat

* **Grup "Tim"** otomatis dibuat saat workspace dibuat; semua anggota langsung masuk.
* **Chat pribadi** lewat ikon chat di kanan atas (pilih anggota).
* Status pesan: *Terkirim* / *Dibaca N* (read receipt nyata dari server).
* Identitas pengirim + timestamp tampil di setiap pesan; titik hijau = anggota online.
* Tombol **barcode** di kotak pesan mengirim kartu barcode; Operator bisa mengetuk kartu
  itu untuk langsung membuka form barang (terisi barcode-nya).
* Pesan disimpan di SQLite server; anggota yang bukan bagian ruang chat mendapat 403.

---

## 8b. Tema Terang / Gelap / Sistem

**Pengaturan → Tema Tampilan** berisi tiga pilihan: **Terang**, **Gelap**, dan **Sistem**
(mengikuti setelan Android, termasuk berubah otomatis saat HP masuk mode malam).

* Pilihan disimpan di perangkat (`localStorage`), tetap terpakai setelah aplikasi ditutup.
* Mode gelap memetakan ulang seluruh palet: latar, kartu, input, dialog, navigasi bawah,
  sheet, dan badge — sehingga kontras tetap aman tanpa mengubah struktur halaman.
* Tombol yang sedang dipakai ditandai hijau di daftar pilihan.
* **Header atas** memakai token tema: Light `#FFFFFF` dengan teks/ikon gelap, Dark `#0F1714`
  dengan teks/ikon terang. Tidak ada lagi latar putih yang tertinggal di Dark Mode,
  termasuk header, tombol header, bilah bawah, dan sheet.
* **Bilah status Android** ikut berubah (warna + ikon terang/gelap) lewat jembatan native
  `setStatusBarTheme`; di browser, `<meta name="theme-color">` yang menyesuaikan.

## 9. Keamanan & pemulihan

| Kebutuhan | Cara |
|---|---|
| Password tidak plaintext | PBKDF2-HMAC-SHA256, 40.000 iterasi, salt 16 byte (`shared/ak-crypto.js`) |
| Sesi perangkat | Tabel `sessions` + `devices`; 30 hari; token 32 byte |
| Logout | tombol **Keluar** mencabut sesi + perangkat |
| Cabut akses | *Pengaturan Keamanan → Perangkat/Sesi → Cabut* (Owner bisa mencabut anggota lain) |
| Reset password | *Anggota → Kelola → Reset Password* → password sementara + semua sesi dicabut |
| Akun nonaktif | *Anggota → Kelola → Nonaktifkan* → login ditolak, sesi dicabut |
| Hapus akun | *Anggota → Kelola → Hapus* → akun dihapus lunak, riwayat aktivitas tetap ada |
| Pembatasan percobaan login | 3 kali gagal → tunggu (15–300 detik), per username+IP |
| Isolasi antar-workspace | semua query memakai `workspace_id` (diuji) |
| Backup | *Pengaturan Keamanan → Ekspor* (teks JSON, salin & simpan) |
| Restore | *Pengaturan Keamanan → Pulihkan*, tempel JSON |

**Catatan jujur tentang keamanan LAN**

* Server memakai HTTP biasa di LAN (tanpa TLS) karena tanpa sertifikat/domain. Artinya
  siapa pun di Wi-Fi yang sama dan bisa menyadap paket dapat membaca lalu lintas —
  **gunakan hotspot/Wi-Fi pribadi**, bukan Wi-Fi publik kafe.
* PIN ruang disimpan **hanya sebagai hash** di server; HP Owner menyimpan PIN di
  `localStorage` untuk membuat QR. Kalau PIN bocor: buat PIN baru (PIN lama langsung mati).
* Inti server hidup di WebView, jadi server hanya aktif selama aplikasi Operator hidup.
  Ini konsekuensi dari APK tanpa proses latar khusus — bukan bug yang disembunyikan.

---

## 9b. Panduan singkat di tiga HP (langkah demi langkah)

1. **HP 1 (Owner/Syarif)** — pasang APK → buka → **Toko → Buat Workspace** → isi nama toko,
   nama Anda, username, password → **Buat Workspace**. Catat **Room ID** + **PIN**.
2. HP 1 → **Pengaturan → Server Lokal HP Ini** → pastikan **RUNNING**, **port 8787**,
   dan **IP lokal** tampil (mis. `192.168.1.5:8787`). Bila **STOPPED** → tekan **START SERVER**.
3. **HP 2 & HP 3** — pasang APK → buka → aplikasi mencari server sendiri (7 detik sekali)
   dan menampilkan *"Tersambung otomatis"*. Bila tidak ketemu: **Pengaturan → Cari Server**,
   atau **Toko → Masuk → Ubah alamat** = `http://<IP HP 1>:8787`.
4. HP 1 → **Anggota → Tambah Akun Baru** → buat **Devan** & **Wawan** (peran Scanner,
   password sementara) → **atau** buat **undangan** dan tunjukkan **QR HP Scanner**
   (sudah memuat IP LAN + Room ID + PIN + kode undangan).
5. HP 2 & HP 3 → login / pindai QR → ganti password sementara → masuk.
6. **Uji bareng:** HP 2 & HP 3 sama-sama buka **Toko → Pindai Barcode** dan memindai dua
   barcode (boleh bersamaan). HP 1 menerima kartu di **Scan Inbox** lengkap dengan nama
   scanner + waktu. **Stok tidak berubah** karena scan.
7. **Uji tanpa internet:** matikan data seluler ketiga HP, biarkan Wi-Fi/hotspot menyala →
   scan & chat tetap jalan.
8. **Uji putus–sambung:** matikan Wi-Fi HP 3 → lakukan 2 scan (masuk antrean) → nyalakan
   Wi-Fi lagi → kedua scan masuk **tanpa duplikat**.

## 9c. “Situs tidak dapat dijangkau” saat membuka dari PC/HP lain

Pesan **ERR_ADDRESS_UNREACHABLE** berarti perangkat pembuka tidak satu jaringan dengan alamat
yang diketik — server tetap hidup.

1. Lihat panel server: sejak v1.10.1 setiap alamat diberi label **Wi-Fi** atau **Hotspot HP**.
   Pakai alamat yang jaringannya sama dengan perangkat pembuka.
   * Semua lewat router → alamat **Wi-Fi** (contoh `192.168.10.49:8787`).
   * HP Operator jadi hotspot → alamat **Hotspot HP** (contoh `192.168.49.1:8787`).
2. Matikan **data seluler** dan **VPN** di perangkat pembuka.
3. Jangan pakai Wi-Fi tamu yang mengaktifkan *AP isolation* (perangkat tidak bisa saling lihat).
4. Uji dari HP Operator: `http://127.0.0.1:8787` — kalau terbuka, server sehat.
5. Cara cepat: **Panel Server → QR Alamat Web**, pindai dari HP lain (langsung membuka browser).
6. **PC tetap tidak bisa?** Tombol **PC Tidak Bisa Masuk?** di panel server membuka panduan
   5 langkah. Urutan yang paling sering berhasil:
   * **Kabel USB + Tethering USB** (paling ampuh, tanpa internet): colok kabel data →
     HP → *Hotspot & Tethering* → **Tethering USB** → buka alamat berlabel **USB / Tethering**.
   * **Hotspot dari PC**: Windows → *Pengaturan → Jaringan → Hotspot seluler* → nyalakan,
     lalu HP disambungkan ke Wi-Fi PC itu dan PC memakai alamat **Wi-Fi**.
   * **Hotspot HP**: set band **2,4 GHz**, keamanan **WPA2**, matikan *AP isolation*.
     PC yang hanya mendukung 2,4 GHz atau menolak WPA3 akan gagal mendapat IP.
   * Di Windows: `ipconfig` harus memberi **192.168.x.x** (bukan 169.254.x.x), lalu
     `ping <IP-HP>`; matikan VPN dan firewall profil publik.
7. **Cek apakah PC benar-benar sampai ke server:** buka alamatnya di PC, lalu lihat daftar
   **Perangkat yang sampai ke server (10 menit)** di panel. IP PC muncul → jaringan benar,
   sisanya soal login. Tetap kosong → PC belum menjangkau server (masalah jaringan).
8. **Tunnel (ngrok/Cloudflare) tidak dipakai.** Layanan itu butuh internet di HP **dan**
   relay di luar, jadi melanggar syarat “tanpa internet/VPS”; APK ini juga tidak memuat
   klien tunnel. Gunakan salah satu jalur lokal di atas.

## 10. Pemecahan masalah

| Gejala | Penyebab & solusi |
|---|---|
| Scan Inbox operator kosong / chat tidak berubah | Sejak 1.11.0 data disegarkan otomatis tiap 4 detik; tidak perlu menutup aplikasi. Bila tetap kosong, pastikan HP Scanner benar-benar mengirim (lihat status di layar Scanner) dan kedua HP satu jaringan |
| "Server tidak ditemukan" di HP Scanner | Alamat salah (pakai IP Operator, bukan `127.0.0.1`), HP beda Wi-Fi, atau **AP isolation** aktif di router |
| Panel server menulis "hanya aktif di APK" | APK yang terpasang belum memuat plugin native (`AkLocalServer`) — pasang APK 1.7.2+ dari branch `ci-artifact` |
| Tombol START SERVER tidak bereaksi | Tekan **Periksa Server (tes koneksi)** — hasilnya ditampilkan (port, room, jumlah online). Bila gagal, kirim pesan galatnya |
| Server mati sendiri | Aplikasi Operator ditutup total/dimatikan sistem. Buka lagi; matikan optimasi baterai untuk AmanahKu (Profil → Pengaturan → Baterai tanpa batas) |
| Port 8787 dipakai aplikasi lain | Di `AkLocalServer.start` pakai port lain (mis. 8790) **dan** isi alamat yang sama di HP Scanner: `http://<ip>:8790` |
| Kamera scan tidak muncul (layar hitam) | Tekan **Nyalakan Kamera** → izinkan kamera saat Android bertanya. Aplikasi meminta izin lewat jembatan native (`Android.requestCameraPermission`). Bila pernah ditolak: **Setelan → Aplikasi → AmanahKu → Izin → Kamera → Izinkan**, lalu **Coba Kamera Lagi**. Bila WebView HP itu memang tidak mendukung kamera, pakai **Scan dari Foto** (membuka kamera HP / galeri, dibaca decoder offline) atau ketik manual |
| Kamera "ghost"/beku | Tutup aplikasi kamera lain (kamera hanya bisa dipakai satu aplikasi), lalu **Coba Kamera Lagi**. Pesan penyebab ditampilkan di bawah pratinjau (izin ditolak / kamera dipakai aplikasi lain / tidak ditemukan) |
| Barcode tidak terbaca | Dekatkan kamera, cahaya cukup, atau ketik manual; **Scan dari Foto** mendukung EAN-13/8, UPC, Code-128/39, dan QR |
| Chat tidak masuk | Cek indikator status di Toko: `terhubung`/`offline`. Saat offline, pesan dan scan masuk antrean dan terkirim otomatis saat tersambung |
| Lupa PIN | Owner: *Pengaturan Keamanan → PIN Ruang → Buat PIN Baru* (PIN lama tidak berlaku) |
| Lupa password Owner | Belum ada reset mandiri. Dari PC: `node server/ak-server.js --status` untuk melihat data; reset manual: buka `data/amanahku.db` (atau SQLite Android) dan ganti `pass_hash` dengan hasil `AKCrypto.hashPassword('passwordbaru')`. **Cadangkan dulu.** |

---

## 11. Berkas penting

| Berkas | Isi |
|---|---|
| `shared/ak-core.js` | seluruh aturan server: auth, role, barang, scan, stok, chat, audit, cadangan |
| `shared/ak-crypto.js` | SHA-256, HMAC, PBKDF2, token acak (tanpa dependensi) |
| `server/ak-server.js` | server Node.js: HTTP statis + API + WebSocket + SQLite (`node:sqlite`) |
| `www-src/ak-client.js` | klien: sesi, API, realtime otomatis sambung ulang, antrean offline |
| `www-src/ak-host.js` | inti server di dalam WebView APK (`window.AKServerHost`) |
| `www-src/team-views.html` | tampilan Login, Team, Toko, Scanner, Inbox, Detail Barang, Chat, Anggota, Keamanan |
| `www-src/market.js` | logika UI Tim/Toko/Chat (menggantikan modul 3-user lama) |
| `www-src/qrgen.js` | pembuat QR pairing (diuji dengan decoder jsQR) |
| `native/java/.../AkServer.java` | socket HTTP + WebSocket native Android |
| `native/java/.../AkLocalServerPlugin.java` | plugin Capacitor: start/stop/status + klien HTTP/WS |
| `native/java/.../AkDb.java` + `AkStoreBridge.java` | SQLite Android untuk inti server |
| `scripts/test-server.js` | 56 uji server nyata (HTTP, WebSocket, isolasi, antrean, cadangan) |
| `scripts/test-web.js` | 64 uji UI nyata di jsdom + server lokal sungguhan |
