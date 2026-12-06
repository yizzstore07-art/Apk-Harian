# AmanahKu — APK Android (Capacitor 6 + Java native)

Aplikasi bernama **AmanahKu** (nama di layar utama & Play Store), dibangun dari HTML asli
milik pemilik aplikasi. Ikon launcher: perisai emas + centang pada latar teal bergradasi
(modern, tanpa ornamen AI), tersedia untuk semua density, adaptive icon (Android 8+),
varian bulat, dan themed/monochrome icon (Android 13+).

Aplikasi hasil pembungkusan HTML asli (`www-src/index.html`) menjadi APK Android. Semua fitur
keuangan, agenda, PKL, catatan, foto profil, dan alarm tetap **100% offline**.
**Versi 1.7 mengganti total modul Toko/Chat lama** (3 user tanpa password + server publik `ntfy.sh`)
dengan **login aman + workspace tim + server lokal di HP Operator** — tetap tanpa internet dan
tanpa VPS. Panduan lengkap: [`docs/TIM-LOKAL.md`](docs/TIM-LOKAL.md); hasil audit teknis:
[`docs/AUDIT.md`](docs/AUDIT.md).


## Versi 1.12.0 — rekap keuangan & salin kode scan

| Fitur | Detail |
|---|---|
| **Rekap keuangan harian / bulanan / tahunan** | Menu **Keuangan** kini punya kartu **Rekap Keuangan**: tombol **Hari / Bulan / Tahun**, angka masuk-keluar-saldo periode, panah ‹ › untuk pindah hari/bulan/tahun, rincian **per tanggal** (mode bulan) dan **12 bulan** (mode tahun; ketuk bulan untuk membukanya). |
| **Salin kode scan** | Hasil scan di HP Scanner punya tombol **Salin Kode**; kartu Scan Inbox operator punya **Salin Kode** + **Terima Kode**; sheet **Setujui Scan** juga punya **Salin Kode** di bawah barcode. Memakai clipboard native (`Android.copyText`), jadi bisa ditempel ke chat/catatan. |

Uji: `test-web.js` → **67 lulus** (termasuk hitungan rekap Jan/Feb 2026 dan tombol salin).
Build: workflow `47672540930` **success** → APK **7.821.280 byte**,
SHA-256 `afe63a174c060811954ff7125acb937b0b81f0df1a67edccd72195d75fbb0918`.

## Versi 1.11.2 — scan benar-benar sampai & pesan galat jujur

| Masalah | Penyebab (ditemukan di kode) | Perbaikan |
|---|---|---|
| Scanner kirim, **admin tidak menerima apa pun** | `akScanSend()` langsung memasukkan scan ke **antrean offline** bila status realtime “offline”, walau HTTP masih hidup. Scan tidak pernah dicoba dikirim | Scan **selalu dicoba lewat HTTP**; antrean hanya bila server benar-benar tidak menjawab (status 0) |
| **“Gagal membuat workspace.”** tanpa penjelasan | Pesan generik saat jawaban server tidak terbaca | Pesan kini menyebut **kode HTTP / penyebab** (`server tidak menjawab (jaringan/timeout)`), plus tombol **Cek Ulang Status Server** |
| Server ternyata sudah punya akun | Form setup tetap ditampilkan | Jawaban **409 `already_setup`** otomatis memindahkan ke form **Masuk** |
| Server di HP yang sama | Permintaan lewat IP Wi-Fi bisa gagal | Jika server berjalan di HP ini, permintaan penting diulang lewat **127.0.0.1** |
| Kirim data (POST) gagal di sebagian HP | Klien native memakai keep-alive + timeout 15 dtk | `Connection: close`, timeout **30 dtk**, dan **satu kali coba ulang** otomatis |

Uji: `test-web.js` → **65 lulus**, `test-server.js` → **56 lulus**.
Build: workflow `47221745878` **success** → APK **7.819.172 byte**,
SHA-256 `52aad357bc2e25ddb15f6d6e0f3ab6a2128aec58056bddb68c4b2275fc603881`.

## Versi 1.11.1 — data tidak lagi “menunggu dibuka ulang”

Keluhan nyata di lapangan (Scan Inbox kosong, chat harus refresh, sheet tidak bisa ditutup,
kamera scanner tidak menyala, alarm tanpa tombol matikan) diperbaiki:

| Masalah | Perbaikan |
|---|---|
| **Scan Inbox operator kosong** walau Scanner sudah kirim | Data disegarkan sendiri tiap **4 detik** (Scan Inbox, chat, inventaris) — tidak bergantung pada push WebSocket yang sering mati di WebView Android. |
| **Chat tidak realtime** | Polling 4 detik + pengawas WebSocket: bila 35 detik tanpa kabar, socket disambung ulang otomatis; app kembali ke depan → langsung disegarkan. |
| **Harus keluar-masuk APK** | Tidak perlu lagi: daftar scan/chat/inventaris ikut berubah sendiri. |
| **Sheet “Kelola Anggota” tidak bisa ditutup** | Semua sheet kini punya tombol **×** dan bisa ditutup dengan mengetuk latar gelap. |
| **Kamera Scanner tidak menyala sendiri** | Kamera otomatis dinyalakan saat masuk Scanner (dari menu mana pun), izin diminta sekali, lalu langsung dicoba lagi. |
| **Halaman login muncul terus** | Sesi per HP disimpan permanen; sesi **tidak lagi dihapus** hanya karena jaringan putus. Login ulang hanya bila sesi benar-benar dicabut/kedaluwarsa (30 hari). |
| **Alarm berbunyi tanpa tombol matikan** | Panel **“Alarm berbunyi — Matikan”** selalu muncul di dalam aplikasi saat adzan/alarm berbunyi, walau notifikasi sistem diblokir; izin notifikasi diminta sekali saat pertama pakai. |
| **Bip scanner terlalu pelan** | Gain dinaikkan (0,28 → 0,85) + klik 4 kHz, durasi 130 ms — lebih mirip bunyi kasir. |

Uji: `node scripts/test-web.js` → **64 lulus**, `node scripts/test-server.js` → **56 lulus**.
Build v1.11.1: workflow `47217389275` **success** → APK **7.818.220 byte**,
SHA-256 `3babb649e491a96cd4ae661a1840bf42e7f7bc09372921414d61bd3226004b51`.

## Versi 1.10.4 — diagnosa “PC tidak bisa masuk”

Kalau PC/laptop tidak bisa membuka `http://IP-HP:8787`, sekarang ada alat bantu di
**Pengaturan → Server Lokal** (dan di menu Team):

| Alat | Fungsi |
|---|---|
| **Perangkat yang sampai ke server (10 menit)** | Daftar IP yang benar-benar menghubungi server + waktu terakhir. IP PC muncul? Berarti jaringan sudah benar dan sisanya soal login. Tetap kosong? PC belum menjangkau server — masalah jaringan, bukan akun. |
| **Tombol “PC Tidak Bisa Masuk?”** | Panduan 5 langkah: kabel USB/tethering, hotspot dari PC, hotspot HP 2,4 GHz + WPA2, cek `ipconfig`/`ping` di Windows, dan cara memastikan lewat daftar perangkat. |
| **Catatan tunnel** | ngrok/Cloudflare **tidak dipakai** karena butuh internet di HP + layanan relay di luar — melanggar syarat tanpa internet/VPS. |

Teknis: server Node (`server/ak-server.js`) dan server APK (`AkServer.java`) mencatat IP
pengunjung (maksimal 8, 10 menit terakhir, tanpa data pribadi) dan melaporkannya di
`/api/status` (`devices`) / `status()` plugin. Uji: `test-web.js` **63**, `test-server.js` **56**.
Build: workflow `47208264340` **success** → APK **7.815.412 byte**,
SHA-256 `6f7c8dac3cca6b3149bd3dbda7182aa181bbecc3e40c78feb44bc2b4ec651379`.

## Versi 1.10.3 — bunyi scanner: cukup satu “bip”

* Bunyi hanya keluar **saat barcode terbaca**: satu **bip pendek 2,7 kHz** (khas mesin kasir),
  dibuat lewat Web Audio — tanpa berkas audio, tetap offline, tanpa CDN.
* **Tidak ada nada lain**: nada konfirmasi terkirim, nada gagal, dan nada antrean offline
  dihapus sesuai permintaan. Getar singkat 22 ms tetap ikut saat terbaca.
* Bisa dimatikan di **Pengaturan → Bunyi saat Scan (bip)**; pilihan tersimpan
  (`store.settings.scanBeep`) dan langsung berbunyi sebagai contoh saat dinyalakan.
* Uji: `node scripts/test-web.js` → **62 lulus** (termasuk uji bahwa semua jenis hanya
  menghasilkan satu bip 2,7 kHz dan sakelar mati/hidup).
* Build: workflow `47200513814` **success** → APK **7.813.660 byte**,
  SHA-256 `a5c615690f5174d1c1e57af03ce870ff921ebb20512d58d623f20f64d5f846e2`.

## Versi 1.10.2 — Bunyi “bip” saat scan

* Setiap barcode terbaca di layar Scanner berbunyi **bip tunggal 2,7 kHz** (khas mesin kasir).
* Bisa dimatikan di **Pengaturan → Bunyi saat Scan (bip)**.

## Versi 1.10 — Multi-device (Android + PC + Laptop) & tema header

| Perubahan | Detail |
|---|---|
| **Buka dari browser PC/laptop** | Server di HP Operator kini menyajikan aplikasi webnya sendiri. Buka `http://IP-HP:8787` di Chrome/Edge/Firefox — tanpa instalasi, tanpa database kedua, memakai workspace & data yang sama. |
| **LAN 0.0.0.0:8787** | Server APK (`AkServer.java`) dan server Node sama-sama bind ke `0.0.0.0`, jadi bisa diakses lewat router, MikroTik/TP-Link, hotspot Android, atau pocket Wi-Fi. |
| **Alamat otomatis di browser** | Halaman memakai origin-nya sendiri sebagai alamat API (`ak-client.js`), tidak perlu mengetik IP. |
| **UI desktop** | Sidebar navigasi (9 menu sama), dashboard lebih lebar, **tabel inventaris**, Scan Inbox 2 kolom, **chat 2 kolom**. Di HP tetap kartu + navigasi bawah. |
| **Header bertema penuh** | Light: putih `#FFFFFF` + ikon gelap. Dark: `#0F1714` + ikon terang. Tidak ada lagi latar putih tertinggal (header, nav, chip, input, sheet). |
| **Status bar Android** | `setStatusBarTheme()` native mengatur warna bilah status/navigasi + ikon; berubah seketika saat tema diganti atau Android masuk mode malam. |
| **Uji** | `node scripts/test-web.js` → 61 lulus; `node scripts/test-server.js` → 55 lulus (termasuk browser nyata login + chat realtime). |

Kalau muncul **“Situs tidak dapat dijangkau / ERR_ADDRESS_UNREACHABLE”**, berarti perangkat
pembuka belum satu jaringan: pakai alamat berlabel **Wi-Fi** (lewat router) atau **Hotspot HP**
(bila HP Operator jadi hotspot), matikan data seluler/VPN, dan pastikan Wi-Fi tamu tidak memakai
*AP isolation*. Tombol **QR Alamat Web** di panel server membuka alamat itu langsung dari HP lain.

Panduan & batasan (kamera browser di http LAN): [`docs/LAPORAN-v1.10.md`](docs/LAPORAN-v1.10.md).

## Versi 1.9 — Pembaruan sistem & tampilan

Rilis 1.9.0 (versionCode 12) merapikan alur kerja Toko dan menambah tema. Tidak ada menu
atau fitur lama yang dihapus; database lama dimigrasikan otomatis.

| Perubahan | Detail |
|---|---|
| **Form Scanner (tanpa harga)** | Setelah barcode terbaca, Scanner mengisi **nama (wajib)** dan **stok (wajib)** + kategori/catatan opsional. Tidak ada kolom harga beli/jual. Tombol **KIRIM KE OPERATOR** hanya aktif bila isian valid. |
| **Scan Inbox Operator** | Menerima nama, stok, kategori, catatan, nama Scanner, dan waktu. Ada tombol **Setujui & Simpan** dan **Tolak** (wajib alasan, tampil di HP Scanner). |
| **Stok tidak pernah ditimpa** | Menyetujui scan barang yang sudah ada memakai **penyesuaian** (+/−). Contoh: stok 12, scan 5, operator isi +5 → 17. Semua delta masuk riwayat stok. |
| **Password bcrypt** | Hash baru `$2b$10$…`; hash PBKDF2 lama tetap diterima lalu dinaikkan otomatis saat login berikutnya. Prasyarat build: `npm install` (bcryptjs) + `node scripts/prepare-web.js`. |
| **Tema Terang / Gelap / Sistem** | Pengaturan → Tema Tampilan; pilihan tersimpan, mode Sistem mengikuti Android, kontras aman untuk kartu, input, dialog, dan navigasi. |
| **Uji otomatis** | `node scripts/test-web.js` → 58 lulus; `node scripts/test-server.js` → 52 lulus. |

Laporan lengkap (perubahan, berkas, uji, cara menjalankan server, cara build APK):
[`docs/LAPORAN-v1.9.md`](docs/LAPORAN-v1.9.md).

## Versi 1.7 — Login aman, Team Workspace, server lokal

| Kebutuhan | Implementasi |
|---|---|
| Login username + password | PBKDF2-HMAC-SHA256 40.000 iterasi + salt (`shared/ak-crypto.js`), sesi token per perangkat, batas 3 percobaan gagal |
| Peran OWNER / OPERATOR / SCANNER | divalidasi **di server** (`requireRole`), bukan hanya di tampilan |
| Workspace privat + undangan | Room ID + PIN (di-hash) + kode undangan sekali pakai; tanpa undangan ditolak |
| Kelola akun dari aplikasi | Operator membuat akun Scanner (password sementara, reset, aktif/nonaktif, hapus dengan riwayat tetap tersimpan) |
| Server lokal universal | socket **HTTP + WebSocket native Android** (`AkServer.java`) — jalan di Wi-Fi router, TP-Link, MikroTik, hotspot HP, pocket Wi-Fi; juga tersedia server Node.js (`server/ak-server.js`) untuk PC |
| Toko & Scanner | kamera/manual → Scan Inbox realtime (kode, nama scanner, waktu, nama barang, stok, harga beli/jual), isi barang baru, cegah duplikat, riwayat stok |
| Chat internal | grup + pribadi, realtime, terkirim/dibaca, timestamp, identitas, online, kartu barcode → form barang |
| Basis data | SQLite (Node & Android) 13 tabel, isolasi `workspace_id`, transaksi stok, audit aktivitas, cadangan/restore |
| UI | layar baru: Login, Team Workspace, Toko, Scanner, Scan Inbox, Detail Barang, Chat, Kelola Anggota, Pengaturan Keamanan, QR pairing |
| **Logo resmi AmanahKu by Riff** | satu aset sumber (`native/res/branding/amanahku-logo-source.png`) → ikon adaptive 5 density + monokrom, splash, halaman Masuk, Tentang Aplikasi, dan identitas di Profil; semua memakai `object-contain` (logo utuh, rasio asli) |
| **Scanner barcode universal** | EAN-13, EAN-8, UPC-A, UPC-E, Code 128, Code 39, ITF — barcode merek apa pun diterima; belum terdaftar = **BARANG BARU** ke Scan Inbox; tidak ada lagi penolakan "bukan barcode AmanahKu" |
| **Panel server nyata** | START/STOP sungguhan, status RUNNING/STOPPED, port 8787, IP lokal otomatis, Room ID otomatis, jumlah HP terhubung, QR pairing ber-IP LAN, tombol tes koneksi — ada di Pengaturan dan Toko |
| **Serba otomatis** | server Owner menyala sendiri (port kosong dicari sendiri), HP Scanner **menemukan server lewat siaran UDP 8788** + alamat & Room ID terisi sendiri, sambung ulang otomatis 1–30 dtk, antrean offline terkirim ulang otomatis |

Arsitektur singkat: **HP Operator = server**. Aplikasi Android membuka port 8787 lewat kode
native, lalu inti server JavaScript (`shared/ak-core.js`) mengolah permintaan dengan SQLite
Android. HP Scanner memakai plugin native (HTTP + WebSocket) — **bukan** `fetch()` ke internet,
sehingga tetap jalan saat internet mati tetapi Wi-Fi/hotspot aktif.

**Tidak ada akun bawaan.** Akun pertama adalah **OWNER (admin)** yang Anda buat sekali lewat
**Toko → Buat Workspace**; akun **Operator** dibuat Owner di **Anggota → Tambah Akun Baru**.
Rincian: `docs/TIM-LOKAL.md` §5a.

## Mulai cepat (pengembang)

```bash
npm ci                                   # Node 22+ (dipakai node:sqlite)
npm test                                 # siapkan www/ + 51 uji web + 47 uji server
npm run server                           # server lokal + sajikan www/ di http://localhost:8787
node server/ak-server.js --setup syarif:Rahasia123:Syarif   # buat Owner (sekali)
cd android && ./gradlew assembleRelease  # APK (setelah npx cap sync android && python3 scripts/apply-native.py)
```

## Perubahan lain yang dilakukan:

1. Aset CDN (Tailwind & Google Fonts) diganti aset lokal → UI benar saat offline.
2. Jembatan native `window.Android` untuk alarm (AlarmManager + foreground service).
3. **Fitur daring dihapus** (versi offline): Asisten AI Gemini + API key, jadwal sholat daring
   (`api.aladhan.com`, `nominatim`), streaming adzan (islamcan / qurancentral), dan deteksi lokasi GPS.
   Jadwal sholat tetap ada dari data kota bawaan + perhitungan astronomi lokal (Kemenag RI),
   dan suara adzan tetap ada dari `adzan.mp3` di dalam app.
4. Laporan PKL (jurnal harian + identitas + rekap) dengan **ekspor PDF** satu tombol,
   **foto profil** (dikompres lalu disimpan offline), dan **catatan** (cari, tag, sematkan).
   Suara pengingat sholat memakai **azan asli** (`res/raw/adzan.mp3`).
5. **Data awal kosong:** aplikasi yang baru dipasang tidak berisi contoh apa pun — tidak ada
   transaksi, kegiatan, tabungan, catatan, jurnal PKL, atau produk contoh, nama profil kosong
   ("Belum diisi"), saldo Rp 0. Semua diisi sendiri oleh pemilik.
6. **Versi 1.5 — toko & 3 user (SUDAH DIGANTI di 1.7, lihat bagian di atas):**
   - Login 3 user: **Devan** & **Syandi** (petugas) dan **Syarif** (Operator).
   - **Scan produk**: kamera **atau foto galeri**. Pemindai memakai decoder sendiri
     (`www-src/barcode1d.js`) untuk **barcode batang EAN-13 / EAN-8 / UPC-A / Code-128 / Code-39**
     plus **QR** (jsQR) — tidak butuh Google Play Services, jadi barcode produk kemasan
     (contoh `8994324300583`) tetap terbaca. Bisa juga ketik kode manual.
   - **Kirim kode ke Operator**: setiap kiriman mendapat **kode tiket** (mis. `AB1234`).
   - **Terima Operator**: panel khusus Operator untuk **Terima**/**Tolak**, plus **input kode manual**
     (dipakai bila HP sedang tanpa internet).
   - ~~Chat antar 3 user lewat kode ruang `ntfy.sh`~~ → diganti chat internal workspace
     (WebSocket lokal) di versi 1.7. Data produk lama tetap disimpan dan bisa diimpor
     lewat **Toko → Impor Produk Lama**.
   - Perbaikan alarm: lihat bagian *Perbaikan alarm 1.5*.

| Item | Nilai |
|---|---|
| Paket | `com.syarif.workspace` |
| Nama aplikasi | **AmanahKu** |
| Capacitor | 6.2.4 (Android) |
| compileSdk / targetSdk / minSdk | 34 / 34 / 22 |
| APK debug | `apk/AmanahKu-release.apk` (9,1 MB) · versionCode 6 / versionName 1.5 |
| Tanda tangan | kunci tetap `keystore/release.p12` (SHA-256 sertifikat `8d6c5c6d…79a774`), dipakai untuk build debug & release |
| SHA-256 APK | `8964edbe240f19014190b8f122dd0ddce7dddfad93d19eaafc0b8dd9847d8829` |
| Build CI | GitHub Actions → artifact `AmanahKu-release-apk`, salinan juga di branch `ci-artifact` |

## Perbaikan alarm 1.5 (notifikasi tidak muncul & suara berbunyi terus)

| Masalah | Penyebab | Perbaikan |
|---|---|---|
| Notifikasi alarm tidak muncul, tapi suara/vibrasi jalan | Channel lama `*_v1` bisa diturunkan/dimatikan pengguna (mis. tidak sengaja di pengaturan Android) sehingga tidak ada notifikasi; action "Matikan" hanya ada di notifikasi | Channel baru `kegiatan_alarm_v2` / `adzan_alarm_v2` (**IMPORTANCE_HIGH**) + channel lama tetap dibuat; notifikasi alarm `ongoing` (tidak bisa digeser hilang) dan selalu punya tombol **Matikan**; panel **Matikan / Tunda 5 menit** tampil di dalam aplikasi saat dibuka dari alarm (`AlarmOverlay.java`) |
| Suara tidak berhenti walau sudah ditekan Matikan | getaran memakai waveform berulang (`repeat=0`) yang tidak selalu bisa dibatalkan, dan nada WebView bisa dipicu ulang setelah alarm dimatikan | getaran dijadwalkan sendiri lewat `Handler` (bisa dibatalkan), nada JS hanya berbunyi bila ada alarm aktif (`if (!currentActiveAlarmPayload) return;`), banner alarm dibatasi 60 detik (adzan 5 menit), dan tombol **Matikan Semua Alarm & Suara** di Pengaturan memanggil `window.Android.stopAlarm()` |
| Izin notifikasi pernah ditolak → alarm bisu selamanya | Dialog izin tidak muncul lagi setelah "jangan tanya lagi" | Jika izin ditolak, aplikasi langsung membuka **pengaturan notifikasi** app; panel **Perhatian** di Pengaturan menjelaskan penyebab (notifikasi, channel, izin Alarm & pengingat, batas baterai) + tombol **Perbaiki** |
| Jadwal adzan besok tidak terpasang | jadwal hanya disinkronkan saat data berubah | sinkronisasi ulang otomatis tiap 5 menit dan setiap app kembali tampil |

## Isi repositori

```
www-src/index.html            HTML asli (satu-satunya sumber tampilan) + font lokal di www-src/fonts/
www-src/market.js             UI Tim/Toko/Scan/Chat (login aman, workspace, scan inbox, chat, anggota)
www-src/team-views.html       markup semua layar Tim (login, team, toko, scan, inbox, barang, chat, anggota, keamanan)
www-src/ak-client.js          klien: sesi, API, WebSocket (native/browser), antrean offline
www-src/ak-host.js            inti server di dalam WebView APK (window.AKServerHost)
www-src/qrgen.js              pembuat QR pairing (diverifikasi dengan decoder jsQR)
shared/ak-core.js             inti server: auth, peran, barang/stok, scan, chat, audit, cadangan
shared/ak-crypto.js           PBKDF2/SHA-256/HMAC/token tanpa dependensi
server/ak-server.js           server Node.js (HTTP + WebSocket + SQLite node:sqlite) untuk PC/Termux
scripts/test-server.js        47 uji server sungguhan (izin, isolasi, konkurensi, chat, cadangan)
docs/TIM-LOKAL.md             panduan build, jalankan server, hubungkan 3 HP, keamanan, masalah
docs/AUDIT.md                 audit teknis: temuan, bukti, perbaikan, yang masih terbuka
www-src/barcode1d.js          decoder barcode 1D offline (EAN-13/8, UPC-A, Code-128, Code-39) — diuji saat build
scripts/prepare-web.js        menyiapkan www/ : Tailwind dikompilasi lokal, font lokal, jembatan native
scripts/apply-native.py       menyalin kode native + izin/receiver/service ke proyek android/
scripts/test-web.js           51 pemeriksaan integrasi HTML <-> native + modul Tim (Node + jsdom)
native/java/...               kode native Java (alarm, bridge, panel Matikan + server LAN: AkServer/AkNet/AkFrames/AkDb)
native/res/raw/adzan.mp3      suara adzan (2,5 MB)
native/res/mipmap-*/…         ikon launcher AmanahKu (20 PNG) + adaptive v26/v33 + sumber SVG
native/res/drawable/ic_launcher_background.xml  latar gradasi ikon
native/res/raw/alarm.mp3      nada alarm kegiatan (9 detik, diputar berulang)
native/test/...               24 unit test native (Robolectric): AlarmManager, notifikasi, suara, reboot, PDF, cadangan, panel Matikan
.github/workflows/build-apk.yml  build APK + jalankan semua tes
TESTING.md                    cara uji + hasil apa adanya (termasuk yang belum bisa diuji di sini)
PERMISSIONS.md                petunjuk izin yang wajib diberikan setelah instal
```

## Cara membuat APK

> Butuh **Node 22+** (`node:sqlite`) dan **JDK 17** + Android SDK 34.

**Otomatis (tanpa PC):** buka tab **Actions → Build APK → Run workflow** (atau push ke `main`/`arena/**`).
Setelah selesai, unduh artifact `AmanahKu-release-apk`, atau ambil dari branch `ci-artifact`
(`AmanahKu-release.apk` + `SHA256SUMS.txt`).

**Di PC:**

```bash
npm ci
node scripts/prepare-web.js      # www/ + tailwind.css lokal
node scripts/test-web.js         # 51 uji UI/HTML/jembatan native
node scripts/test-server.js      # 47 uji server HTTP+WebSocket+SQLite
npx cap sync android
python3 scripts/apply-native.py  # izin, receiver, service, window.Android, unit test
cd android && ./gradlew :app:testDebugUnitTest assembleDebug
# hasil: android/app/build/outputs/apk/release/app-release.apk (build rilis, untuk dipasang)
```

## Cara kerja alarm (native, bukan JS)

1. HTML memanggil `window.Android.syncAlarms([{id,title,body,timestamp,soundType}])`
   setiap data berubah (`syncAllNativeAlarms()`).
2. `AndroidBridge.syncAlarms` → `AlarmScheduler.replaceAll`:
   **semua jadwal lama dibatalkan lebih dulu**, lalu jadwal baru dipasang dengan
   `AlarmManager.setExactAndAllowWhileIdle(RTC_WAKEUP, …)`.
   Jadwal disimpan di device-protected `SharedPreferences` (agar terbaca saat boot terkunci).
3. Waktu alarm tiba → `AlarmReceiver` → `AlarmService` (foreground service `mediaPlayback`)
   memutar `res/raw/adzan.mp3` (sekali, 5 menit maksimal) atau `res/raw/alarm.mp3`
   (berulang, berhenti otomatis setelah 60 detik) memakai stream audio `USAGE_ALARM`
   + getaran + notifikasi layar penuh dengan tombol **Tunda 5 menit** dan **Matikan**.
4. Klik notifikasi membuka app lalu menjalankan `switchTab('agenda')` (kegiatan) atau
   `switchTab('sholat')` (adzan).
5. `BootReceiver` memasang ulang seluruh jadwal setelah reboot, update app,
   `TIME_SET`, dan `TIMEZONE_CHANGED`.
6. Saat engine native aktif, `triggerReminderAlert()` di HTML **dilewati** untuk alarm nyata
   (tidak ada alarm ganda). Hanya key berawalan `test-` (tombol "Tes Adzan"/"Tes Alarm Biasa")
   yang tetap diputar oleh JavaScript.

Dua notification channel: **Alarm Kegiatan** (`kegiatan_channel_v1`) dan **Alarm Adzan** (`adzan_channel_v1`).

## Fitur laporan PKL, foto profil, dan catatan

- **Laporan PKL** (tab **PKL**): isi identitas lengkap lewat tombol **Identitas** (siswa, sekolah,
  instansi, pembimbing, orang tua, foto 3×4 dari foto profil), lalu catat kegiatan harian
  (**+ Jurnal**: tanggal, divisi, jam mulai/selesai, kegiatan, hasil). Rekap jurnal, hari aktif, dan
  total jam dihitung otomatis.
- **Laporan mengikuti template sekolah** (`TEMPLATE LAPORAN PKL 2024-2025.docx`, lihat
  `docs/template-pkl-struktur.md`): sampul, lembar pengesahan sekolah & DU/DI, kata pengantar,
  daftar isi, identitas siswa & instansi, BAB I–IV, agenda harian, laporan berkala, daftar hadir,
  dan jam kerja — 14 halaman A4, terisi otomatis dari data aplikasi.
- **Fleksibel**: menu **Template** mengatur bagian mana yang dicetak (bisa dimatikan), nama kepala
  sekolah + NIP, NIP pembimbing, pimpinan DU/DI, tahun pelajaran, **logo sekolah (foto)**, font
  (Times New Roman/Arial/Calibri/Cambria), ukuran (10–12 pt), spasi (1,15/1,5/2), dan
  **jam kerja mingguan**. Menu **Isi Laporan → Tulis** menyunting semua teks bab (kata pengantar,
  latar belakang, sekilas instansi, penutup, lampiran). Semua tersimpan offline dan bisa
  dikembalikan ke teks bawaan.
- **Ekspor PDF**: tombol **Simpan PDF** memanggil `window.Android.exportPdf(html, nama)`
  (`AndroidBridge` → `PrintManager` dengan kertas A4). Di dialog cetak Android pilih
  **Simpan sebagai PDF**; berkas tersimpan di folder Unduhan dengan nama
  `Laporan-PKL-<nama>-<tanggal>.pdf`. Tanpa internet dan tanpa aplikasi tambahan.
  Pratinjau laporan bisa dibuka lebih dulu (**Pratinjau Laporan**), termasuk tombol **Cetak**.
- **Foto profil**: ketuk avatar di kartu profil (ikon kamera) atau **Ganti Foto**. Gambar dikecilkan
  ke 320×320 JPEG (±30 KB) lalu disimpan di `store.profile.photo` sehingga tetap ada setelah app ditutup.
  **Hapus Foto** mengembalikan avatar inisial.
- **Catatan** (tab **Catatan**): judul, isi, tag (umum/PKL/usaha/pribadi), dan sematkan (pin).
  Ada pencarian langsung; catatan yang disematkan tampil paling atas.
- Semua data baru ikut di key `localStorage['syarif_workspace_v2']`, jadi tetap ada setelah app
  ditutup dan ikut tersimpan pada cadangan JSON.

## Suara pengingat sholat = azan

- Jadwal sholat dikirim ke native dengan `soundType: 'adzan'`; `AlarmService` memutar
  `android.resource://com.syarif.workspace/res/raw/adzan.mp3` sekali sampai selesai
  (maksimal 5 menit) pada channel **Alarm Adzan**, dengan getaran dan notifikasi layar penuh.
- Pengingat persiapan sebelum sholat (`prayerPreMinutes`) memakai nada alarm biasa (`res/raw/alarm.mp3`),
  sehingga azan hanya berbunyi tepat waktu sholat.
- Di WebView/browser (tombol **Tes Adzan**), `adzan.mp3` yang sama diputar lewat Web Audio
  (`fetch('res/raw/adzan.mp3')` → berkas lokal, bukan jaringan); melodi offline hanya dipakai
  sebagai cadangan bila berkas gagal dimuat.

## Data & penyimpanan

- Semua data (keuangan, tabungan, agenda, pengaturan) tetap di `localStorage` key
  `syarif_workspace_v2` di dalam WebView app — sama seperti HTML asli, dan tidak dihapus saat app ditutup.
- Tidak ada API key atau kredensial apa pun di dalam app. Kunci lama di
  `localStorage['amanahku_gemini_key_v1']` otomatis dihapus saat app dibuka.
- Tidak ada permintaan jaringan sama sekali (0 URL jaringan; satu-satunya `fetch()` membaca berkas
  suara lokal `res/raw/adzan.mp3`), jadi seluruh fitur berjalan dengan internet mati / mode pesawat.
- Data baru: `store.pkl` (identitas + jurnal), `store.notes` (catatan), `store.profile.photo` (foto profil).

## Izin wajib setelah instal

Lihat **[PERMISSIONS.md](PERMISSIONS.md)**. Singkatnya: buka **Pengaturan (ikon gerigi)**, ketuk
**Aktifkan** berulang sampai notifikasi, "Alarm & pengingat", dan "Baterai: Tidak dibatasi" aktif;
di HP Xiaomi/Oppo/Vivo/Samsung tambahkan **Autostart** dan kunci app di Recent Apps.

## Memasang / memperbarui APK ("Aplikasi tidak terpasang")

Build runner membuat `debug.keystore` baru setiap kali, sehingga APK lama dan baru punya
sertifikat berbeda dan Android menolak pembaruan. Sejak versi 1.2 semua APK ditandatangani
dengan **kunci tetap** `keystore/release.p12` (`signingConfigs.syarif` di
`android/app/build.gradle`, dipatch otomatis oleh `scripts/apply-native.py`),
dan CI memverifikasi sidik jarinya (`keystore/FINGERPRINT.txt`) — build dengan tanda tangan
berbeda akan gagal.

Kalau HP masih berisi APK versi lama (1.0/1.1, kunci berbeda):

1. Buka app lama → **Profil → Simpan File** (cadangan `.json` masuk folder **Unduhan**).
2. Hapus app lama (uninstall).
3. Pasang APK baru dari `apk/AmanahKu-release.apk`.
4. Buka app → **Profil → Muat File** → pilih cadangan tadi.

Cadangan berisi seluruh data (keuangan, tabungan, agenda, PKL, catatan, foto profil, pengaturan).
Tombol **Unduh JSON** / **Pulihkan** tetap ada untuk memakai berkas cadangan di luar app.

Pesan galat lain: *file tidak bisa diklik* → buka lewat Files/My Files; *Play Protect* →
"Instal tetap"; *"Diblokir karena membahayakan"* → izinkan "Instal aplikasi tak dikenal"
untuk aplikasi Files yang dipakai memasang.

## Pengujian

Lihat **[TESTING.md](TESTING.md)** — berisi perintah tes otomatis yang sudah dijalankan beserta
hasilnya, dan daftar pengujian yang **harus** dilakukan di HP (tidak bisa dijalankan di lingkungan build).
