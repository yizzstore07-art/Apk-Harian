# Laporan v1.10 — Multi-Device (Android, PC, Laptop) & Tema Header

Tanggal: 3 Desember 2026 · Versi: **1.10.2 (versionCode 15)** · Basis: v1.9.0

Ringkas: aplikasi sekarang **bisa dibuka langsung dari browser PC/laptop** (Chrome, Edge,
Firefox, Safari) pada alamat IP HP Operator `http://IP-HP:8787`, memakai **database workspace
yang sama** — tidak ada database kedua, tidak butuh internet/VPS. Tampilan desktop ditambah
(sidebar, tabel inventaris, chat dua kolom) dan header atas kini mengikuti tema dengan benar.

---

## 1. Multi-device: siapa jadi server, siapa jadi klien

| Perangkat | Cara masuk | Data |
|---|---|---|
| **HP Operator (Android)** | APK → **Pengaturan → Panel Server → START** | SQLite di HP (sumber data) |
| **HP Scanner (Android)** | APK → **Masuk → Cari Server Otomatis**/QR | sama (lewat Wi-Fi/hotspot) |
| **PC Windows / laptop** | Browser: `http://IP-HP:8787` | sama, tanpa instal apa pun |
| Tablet/iPad/HP lain | Browser alamat yang sama | sama |

* Server mendengarkan **0.0.0.0:8787** (bukan 127.0.0.1) di dua jalur:
  * APK: `native/java/com/syarif/workspace/AkServer.java` → `socket.bind(new InetSocketAddress("0.0.0.0", port))`
  * PC opsional: `server/ak-server.js` → `host: '0.0.0.0'`
* **Baru:** server APK kini juga **menyajikan aplikasi web** (`assets/public`) kepada browser
  LAN, bukan hanya API. Sebelumnya perangkat lain hanya mendapat JSON 404 di `/`.
* Browser memakai origin halaman sendiri sebagai alamat API (`ak-client.js` →
  `location.origin`), jadi pengguna **tidak mengetik IP** dan tidak ada CORS.
* Router, MikroTik, TP-Link, hotspot Android, pocket Wi-Fi: sama saja — selama perangkat satu
  jaringan dan APK dapat IP lokal, alamat itu yang dibuka.

### Pintasan praktis

1. Di HP Operator: START server → catat alamat **LAN** yang tampil (mis. `192.168.1.5:8787`).
2. Di PC: buka Chrome/Edge → ketik `http://192.168.1.5:8787`.
3. Login dengan akun workspace yang sama (Owner/Operator/Scanner).
4. Semua perubahan (scan, stok, chat) tampil realtime di semua perangkat melalui WebSocket.

---

## 2. Tampilan desktop (≥1024px)

| Bagian | Perilaku desktop |
|---|---|
| Navigasi | **Sidebar kiri 248px** berisi 9 menu yang sama (Beranda … Profil). Bilah bawah HP disembunyikan hanya di layar lebar; urutan & fungsi menu tidak berubah. |
| Dashboard | Isi melebar (maks. 1240px) dan kartu beranda mengalir 2 kolom. |
| Inventaris | Otomatis menjadi **tabel** (Barang, Kategori, Stok, Harga beli, Harga jual), klik baris untuk detail. Di HP tetap kartu. |
| Scan Inbox / Kiriman | Dua kolom kartu. |
| Chat | Dua kolom: daftar ruang di kiri, percakapan + kolom tulis di kanan. |
| Scanner | Kamera tetap dipakai bila perangkat punya kamera (lihat catatan §5). |
| Anggota | Dua kolom kartu anggota. |
| Layout | Menyesuaikan saat jendela diubah ukuran (tabel ↔ kartu) tanpa memuat ulang. |

---

## 3. Header & tema (Light / Dark / System)

Warna header tidak lagi ditulis per elemen, tetapi lewat **token tema** terpusat di
`www-src/index.html`:

| Token | Light | Dark |
|---|---|---|
| `--ak-header-bg` | `#FFFFFF` | `#0F1714` |
| `--ak-header-fg` | `#0B1512` | `#EAF3EF` |
| `--ak-header-sub` | `#5A6B64` | `#8CA099` |
| `--ak-header-border` | `#E3E9E6` | `#1E2A26` |
| `--ak-header-chip` | `#F3F6F5` | `#18221F` |

* Header (`header.ak-topbar`), tombol kota, tombol pengaturan, dan bilah bawah
  (`nav.ak-bottomnav`) memakai token tersebut — tidak ada lagi `bg-white/90` yang tertinggal.
* Sisa latar putih transparan `bg-white/50…95`, `bg-zinc-50/60…80`, `bg-zinc-100/80`
  dipetakan ke gelap; chip `bg-white/5` & `/10` pada kartu hijau sengaja dibiarkan.
* Dokumen laporan PKL (kertas) tetap **putih** walau mode gelap.
* Status bar Android ikut berubah: `window.Android.setStatusBarTheme(dark)` mengatur warna
  bilah status/navigasi + ikon terang/gelap. Warna awal juga disetel di `styles.xml`
  (`ak_header_light`, `windowLightStatusBar`).
* Browser: `<meta name="theme-color">` berubah `#FFFFFF` ↔ `#0F1714` mengikuti tema.
* Mode **Sistem** memakai `prefers-color-scheme`; saat Android/Windows berpindah mode malam,
  header, navigasi, dan status bar ikut tanpa membuka ulang aplikasi.
* Tema tetap tersimpan di `localStorage` setelah aplikasi ditutup.

---

## 4. Berkas yang berubah

| Berkas | Perubahan |
|---|---|
| `native/java/.../AkServer.java` | `serveWeb()` + `mimeOf()`: menyajikan HTML/JS/CSS/gambar ke browser LAN, `HEAD`, fallback index, blokir `..` & `capacitor.*` |
| `native/java/.../AndroidBridge.java` | `setStatusBarTheme(boolean dark)` (warna + ikon bilah status/navigasi) |
| `scripts/apply-native.py` | `patch_status_bar_theme()` → `colors.xml` & `styles.xml`; versi 1.10.0/13 |
| `server/ak-server.js` | `www` otomatis aktif bila folder `www/` ada; opsi `--no-www` |
| `www-src/ak-client.js` | Browser memakai `location.origin` sebagai alamat server |
| `www-src/index.html` | token tema header/nav, sidebar desktop, CSS media query ≥1024px, meta theme-color dinamis, `akSidebarActive()` |
| `www-src/team-views.html` | gaya tabel inventaris, grid desktop (inbox, anggota, scan, chat dua kolom) |
| `www-src/market.js` | `akItemsTableHtml()` + `akLayarLebar()`, render ulang saat resize, sidebar ikut menu aktif, pesan kamera di http LAN |
| `.github/workflows/build-apk.yml` | penjaga regresi: sidebar, header tema, serveWeb, 0.0.0.0, setStatusBarTheme |
| `scripts/test-web.js` | +3 pemeriksaan (header/tema, desktop/sidebar/tabel/chat, origin browser) → **61** |
| `scripts/test-server.js` | +3 pemeriksaan (sajian web untuk PC, bind 0.0.0.0, **browser nyata** login + realtime) → **55** |

---

## 5. Uji & batasan (jujur)

Hasil otomatis terakhir: **61/61 web**, **55/55 server**.

Yang **sudah** dibuktikan otomatis (bukan sekadar klaim):

* Halaman `http://127.0.0.1:<port>/` yang disajikan server **dimuat penuh di jsdom** (HTML +
  `tailwind.css` + semua skrip), lalu **login**, membaca barang yang dibuat dari "HP" lain,
  dan menerima **chat realtime** lewat WebSocket — semuanya tanpa plugin native.
* Server menolak path traversal (`/../package.json`) dan tidak menyajikan
  `capacitor.config.json`.
* Bind socket benar-benar **0.0.0.0** (diperiksa dari `server.address()`), sementara `127.0.0.1`
  tetap melayani permintaan.

Yang **belum** bisa diuji di sandbox ini:

1. **Uji fisik 3 perangkat** (router, hotspot, tanpa internet) — butuh HP & PC nyata.
2. **Kamera browser lewat http LAN** — Chrome/Edge hanya mengizinkan kamera pada `https://`
   atau `localhost`. Lewat `http://192.168.x.x:8787` kamera diblokir browser; aplikasi
   menampilkan pesan jelas dan tetap menyediakan **Scan dari Foto** serta **input manual**.
   Kamera di **APK** tetap normal (izin native).
3. Tampilan visual piksel-per-piksel — diverifikasi lewat struktur DOM/CSS & suite jsdom,
   bukan tangkapan layar perangkat.

---

## 5b. Kalau muncul “Situs tidak dapat dijangkau / ERR_ADDRESS_UNREACHABLE”

Ini **bukan** bug aplikasi dan bukan server mati — pesan itu berarti perangkat yang membuka
browser tidak punya jalur ke alamat tersebut. Urutan pemeriksaan:

1. **Cocokkan alamat dengan jaringan** (paling sering):
   * HP Operator tersambung ke Wi-Fi router → alamat **Wi-Fi** (mis. `192.168.10.49:8787`).
   * HP Operator menjadi **hotspot** → alamat **Hotspot HP** (mis. `192.168.49.1:8787`).
   * PC/HP pembuka harus berada di jaringan yang **sama** dengan alamat yang dipakai.
   Sejak v1.10.1 panel server menampilkan label **Wi-Fi / Hotspot HP** di setiap alamat, jadi
   tidak perlu menebak.
2. **Matikan data seluler** di perangkat pembuka (sebagian HP memaksa lalu lintas lewat seluler).
3. **Matikan VPN** di HP/PC pembuka — VPN biasanya memblokir alamat LAN.
4. Pastikan Wi-Fi router tidak memakai **isolasi klien / AP isolation** (umum di Wi-Fi tamu).
5. Cek dari HP Operator sendiri: `http://127.0.0.1:8787`. Kalau ini terbuka berarti server
   sehat dan masalahnya murni jaringan.
6. Buka hotspot dari HP Operator (Pengaturan → Hotspot) lalu sambungkan perangkat pembuka ke
   hotspot itu, dan pakai alamat berlabel **Hotspot HP**.

Cara tercepat: **Pengaturan → Panel Server → QR Alamat Web** → pindai dari HP lain, atau
salin alamat → tempel di Chrome/Edge.

## 6. Cara pakai

### A. Lewat APK (rekomendasi)

1. Pasang APK di HP Operator, buat/masuk workspace.
2. **Pengaturan → Panel Server → START** → alamat LAN muncul.
3. Di PC/laptop: buka `http://<alamat-LAN>:8787` dengan Chrome/Edge/Firefox.
4. Login akun yang sama. Data & chat otomatis sinkron.

### B. Lewat komputer sebagai server (opsional)

```bash
npm install
node scripts/prepare-web.js
node server/ak-server.js            # 0.0.0.0:8787, otomatis menyajikan www/
# browser: http://IP-KOMPUTER:8787
```

## 6b. Hasil build (terverifikasi)

| Item | Hasil |
|---|---|
| Workflow | `47190829805` — **success** (commit `0889aba`) |
| Uji web / server | 61 lulus / **55 lulus** (termasuk uji browser nyata) |
| Unit test native | 24 lulus |
| APK rilis | `AmanahKu-release.apk` — **7.810.382 byte** |
| SHA-256 | `06d9e9f06bd87805f11444cda9ce1a89e0f247abff02821dbe657ad4f6d5c42c` |
| Verifikasi | `sha256sum -c SHA256SUMS.txt` → **OK** |
| Isi APK | `assets/public/index.html` memuat `ak-sidebar`, `ak-table`, `setStatusBarTheme`, `QR Alamat Web`, panduan `ERR_ADDRESS_UNREACHABLE` |

### v1.10.1 (versionCode 14) — perbaikan panduan alamat

* Panel server menampilkan **setiap alamat dengan label** (Wi-Fi / Hotspot HP / USB) + tombol
  **Salin** per alamat.
* Tombol **QR Alamat Web** → QR berisi `http://IP:8787`, dipindai dari HP lain langsung membuka
  browser; ada panduan bila muncul *ERR_ADDRESS_UNREACHABLE*.
* Tombol **Buka di HP Ini** memakai Intent native (`window.Android.openUrl`) — bukan tombol palsu.
* Build: workflow `47196292781` **success**, APK **7.812.440 byte**,
  SHA-256 `6b6c69ff214f89fbf1b1fd735c504e71ee9e9cb400c13265342079a49bbac9f7` (dicek ulang di
  branch `ci-artifact` dengan `sha256sum -c`).

### v1.10.2 (versionCode 15) — bunyi scanner

* Barcode terbaca → **bip 2,7 kHz** (square wave, ~95 ms) meniru mesin kasir; terkirim → dua
  nada; gagal → nada rendah; antrean offline → nada sedang. Getar singkat ikut.
* Web Audio tanpa berkas audio (offline), konteks dibuka pada sentuhan pertama agar tidak
  diblokir autoplay Android/Chrome.
* Sakelar **Pengaturan → Bunyi saat Scan (bip)**, tersimpan di `store.settings.scanBeep`,
  berbunyi contoh saat dinyalakan.
* Uji web naik ke **62** pemeriksaan (frekuensi, pemicu, pola nada, sakelar).
* Build: workflow `47199013610` **success**, APK **7.813.704 byte**,
  SHA-256 `a8557593baf2d80d2dcc6d0567a8fa9305170aee0c33dafb6a7c1b10cad78e52`
  (`sha256sum -c` OK di branch `ci-artifact`).

### v1.10.3 (versionCode 16) — bunyi hanya saat scan

* Sesuai permintaan pengguna (“cuma pas scan doang”): nada konfirmasi terkirim, nada gagal,
  dan nada antrean **dihapus**. Semua jalur memakai satu bip identik 2,7 kHz (±95 ms).
* Getar disederhanakan menjadi 22 ms setiap barcode terbaca (sebelumnya pola khusus gagal).
* Fungsi `akScanBeep(jenis)` tetap ada agar pemanggil lama tidak rusak; argumennya kini
  diabaikan dan selalu menghasilkan satu bip.
* Uji web tetap **62** dan diperketat: `akScanBeep('kirim'|'gagal'|'antre')` masing-masing
  harus menghasilkan **tepat satu** nada 2,7 kHz.
* Versi naik ke **1.10.3 / versionCode 16**.
* Build: workflow `47200513814` **success**, APK **7.813.660 byte**,
  SHA-256 `a5c615690f5174d1c1e57af03ce870ff921ebb20512d58d623f20f64d5f846e2`
  (`sha256sum -c` OK di branch `ci-artifact`). Isi APK dicek: penanda *“Satu bunyi saja”*
  ada, dan tidak ada lagi pemanggilan `akScanBeep('kirim'/'gagal'/'antre')`.
* **Belum diuji di 3 HP fisik** — perilaku audio (kebijakan autoplay WebView) diverifikasi
  lewat uji jsdom + pemeriksaan isi APK, bukan telinga di perangkat nyata.

### v1.10.4 (versionCode 17) — diagnosa “PC tidak bisa masuk”

* Pengguna melaporkan PC tetap tidak bisa membuka `http://IP-HP:8787` (hotspot/LAN sama).
  Tunnel (ngrok/Cloudflare) **ditolak** sebagai solusi: butuh internet di HP + relay di luar,
  bertentangan dengan syarat tanpa internet/VPS, dan APK tidak memuat klien tunnel.
* Fitur baru:
  * Server mencatat IP perangkat yang menghubungi (maks 8 IP, 10 menit, tanpa data pribadi):
    Node → `devices` di `/api/status`; APK → `devices` di `AkLocalServer.status()` (native
    `AkServer.recentPeers()`).
  * Panel server menampilkan **“Perangkat yang sampai ke server (10 menit)”** + waktu
    terakhir. Kosong = PC belum menjangkau server (jaringan), bukan masalah login.
  * Tombol **“PC Tidak Bisa Masuk?”** → panduan 5 langkah: Tethering USB, hotspot dari PC,
    hotspot HP 2,4 GHz/WPA2, `ipconfig`/`ping` di Windows, dan cara membaca daftar perangkat.
* Uji: `test-web.js` **63** (termasuk daftar perangkat & isi panduan), `test-server.js` **56**
  (termasuk `X-Forwarded-For` 192.168.1.77 tercatat, loopback ditandai `self`).
* Versi **1.10.4 / versionCode 17**.
* Build: workflow `47208264340` **success**, APK **7.815.412 byte**,
  SHA-256 `6f7c8dac3cca6b3149bd3dbda7182aa181bbecc3e40c78feb44bc2b4ec651379`
  (`sha256sum -c` OK di branch `ci-artifact`); isi APK memuat panel “Perangkat yang sampai
  ke server”.
* **Batasan jujur:** daftar perangkat di APK baru terverifikasi lewat kompilasi + uji Node
  dan jsdom, belum dicoba di jaringan nyata (butuh PC + HP fisik).

### v1.11.1 (versionCode 19) — realtime & kegunaan harian

Keluhan pengguna (diringkas) dan perbaikannya:

| Keluhan | Akar masalah / perbaikan |
|---|---|
| Scan Inbox admin kosong walau Scanner sudah kirim | Update hanya bergantung push WebSocket. Ditambah **polling 4 detik** (`akPollTick`) untuk scans/chat/inventaris saat layar aktif & pengguna tidak sedang mengetik/membuka sheet. |
| Chat tidak realtime, harus refresh | Sama seperti di atas + **pengawas socket**: bila 35 detik tanpa kabar padahal status online, sambung ulang (`_forceReconnect`); `resume()` dipanggil saat app kembali ke depan. |
| “Harus keluar APK dulu” | Hilang karena data ikut berubah tanpa restart. |
| Sheet Kelola Anggota tidak bisa ditutup | `akSheetOpen()` sekarang selalu menyisipkan tombol **×** dan latar gelap bisa diketuk untuk menutup. |
| Kamera Scanner tidak menyala otomatis | `switchTab('scan')` (jalur menu bawah/sidebar) juga memicu `akScanCamera(true)`; izin tetap diminta sekali lalu dicoba ulang. |
| Login berulang tiap buka APK | `akBootInti()` tidak lagi menghapus sesi saat `/api/me` gagal karena jaringan/5xx; sesi hanya dibuang pada 401/403. Sesi 30 hari tetap tersimpan per HP. |
| Alarm berbunyi tanpa tombol matikan | `AlarmService` memanggil `MainActivity.onAlarmRinging()` → panel native “Matikan/Snooze” muncul walau notifikasi diblokir; JS juga punya bar `#ak-alarm-bar`. Izin notifikasi diminta sekali saat login pertama. |
| Bip scanner terlalu pelan | Gain 0,28 → 0,85, dua komponen nada (2,7 kHz 130 ms + 4,1 kHz 50 ms). |

Uji: `test-web.js` **64** (tambah uji tombol tutup sheet, polling scan, panel alarm), `test-server.js` **56**.
Versi **1.11.1 / versionCode 19** (sesi diperpanjang 30 hari → 1 tahun agar login benar-benar sekali per HP).

**Belum teruji di HP fisik:** perilaku polling saat layar mati, izin notifikasi per merek,
dan kamera WebView di perangkat nyata.

Build v1.11.1: workflow `47217389275` **success**, APK **7.818.220 byte**,
SHA-256 `3babb649e491a96cd4ae661a1840bf42e7f7bc09372921414d61bd3226004b51`
(`sha256sum -c` OK di branch `ci-artifact`).

### v1.11.2 (versionCode 20) — “Gagal membuat workspace” & scan tak sampai

* **Bug nyata ditemukan:** `akScanSend()` mengantrekan scan begitu status realtime
  `offline`, tanpa mencoba HTTP. Di HP yang WebSocket-nya mati (kasus yang sama dengan
  keluhan chat), scan **tidak pernah** sampai ke Scan Inbox admin. Sekarang scan selalu
  dicoba lewat HTTP dan hanya diantrekan bila server benar-benar tidak menjawab.
* **Pesan galat jujur:** setup/login menampilkan kode HTTP + pesan server
  (`akPesanGalat`), bukan lagi “Gagal membuat workspace.”; ada tombol
  **Cek Ulang Status Server**; jawaban `409 already_setup` langsung memindahkan ke
  form Masuk.
* **Jalur 127.0.0.1:** bila server berjalan di HP itu sendiri, permintaan penting
  (`/api/setup`, `/api/auth/login`) diulang lewat loopback sehingga bebas masalah
  hotspot/router (`akKirimPenting`, `akAlamatLocalhost`).
* **Klien native (POST):** `Connection: close`, batas baca 30 dtk, dan satu kali coba
  ulang (`AkNet`, `AkLocalServerPlugin`).
* **Anti data basi:** polling tidak lagi menimpa daftar scan dengan jawaban yang diminta
  sebelum scan terakhir dikirim (`AK.lastScanWriteAt`), dan scan baru tidak terduplikasi.
* Uji: web **65**, server **56**. Versi **1.11.2 / versionCode 20**.
* Build: workflow `47221745878` **success**, APK **7.819.172 byte**,
  SHA-256 `52aad357bc2e25ddb15f6d6e0f3ab6a2128aec58056bddb68c4b2275fc603881`
  (`sha256sum -c` OK di branch `ci-artifact`).
* **Belum terverifikasi di HP pengguna:** apakah POST /api/setup benar-benar gagal karena
  jaringan atau karena sebab lain. Versi ini menampilkan kode HTTP + pesan server sehingga
  penyebabnya bisa dibaca langsung dari layar.

### v1.12.0 (versionCode 21) — rekap keuangan & salin kode

* **Keuangan:** kartu *Rekap Keuangan* (`www-src/index.html`) dengan mode **hari/bulan/tahun**,
  panah periode, rincian per tanggal (bulan) dan 12 baris bulan (tahun, bisa diketuk untuk
  pindah ke bulan itu). Semua dihitung dari `store.transactions` yang sudah ada — tanpa
  perubahan skema data, jadi data lama langsung terpakai.
* **Toko:** tombol **Salin Kode** di hasil scan, kartu Scan Inbox, daftar *Kiriman Saya*, dan
  sheet *Setujui Scan*; label tombol operator diubah menjadi **Terima Kode**. `akSalinTeks`
  kini menerima label (`Kode`/`Alamat`) sehingga notifikasi tidak lagi selalu "Alamat disalin".
* Uji: `test-web.js` **67** (rekap Jan 100.000/40.000/60.000, 12 bulan, geser tahun;
  tombol salin memanggil clipboard), `test-server.js` **56**.
* Versi **1.12.0 / versionCode 21**.
* Build: workflow `47672540930` **success**, APK **7.821.280 byte**,
  SHA-256 `afe63a174c060811954ff7125acb937b0b81f0df1a67edccd72195d75fbb0918`
  (`sha256sum -c` OK di branch `ci-artifact`).

### C. Build APK

```bash
npx cap sync android
python3 scripts/apply-native.py     # 1.10.3 / versionCode 16, tema bilah status, ikon, signing
cd android && ./gradlew assembleRelease
```

Atau lewat GitHub Actions (artefak `AmanahKu-release.apk` + `SHA256SUMS.txt` di branch
`ci-artifact`).
