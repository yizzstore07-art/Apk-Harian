# Laporan v1.9 — SYSTEM UPGRADE & UI REDESIGN (AmanahKu by Riff)

Tanggal: 3 Desember 2026 · Versi: **1.9.0 (versionCode 12)** · Basis: v1.8.0 (`01edbf0`)

Dokumen ini menjawab 13 poin permintaan. Semua dikerjakan **di atas aplikasi yang sudah ada**
(tidak ada pembangunan ulang, tidak ada fitur lama yang dihapus, struktur navigasi tidak berubah).

---

## 1. Ringkasan hasil per poin

| # | Permintaan | Status | Keterangan singkat |
|---|---|---|---|
| 1 | Login username+password, sesi aman, hash kuat, brute force, perangkat, isolasi | **Selesai** | Password kini **bcrypt cost 10** (`$2b$10$…`), hash PBKDF2 lama dinaikkan otomatis saat login berikutnya. Login/logout, token per perangkat, batas 3 percobaan gagal (429), daftar/cabut perangkat, semua query memakai `workspace_id`. Pengguna tidak bisa "membuat nama" sendiri tanpa akun dari Owner/Operator. |
| 2 | Owner kontrol penuh; Operator kelola akun Scanner; semua perubahan tercatat | **Selesai** | `createMember` menolak OPERATOR/OWNER dari akun Operator; role divalidasi di server; reset password + password sementara + wajib ganti; aktif/nonaktif mencabut sesi; hapus = soft delete dengan riwayat tetap; semua masuk `audit`. Owner tidak bisa dihapus/diturunkan. |
| 3 | HP Operator jadi server (HTTP + WebSocket), START/STOP nyata, IP/port/Room/PIN/QR, reconnect, antrean offline | **Selesai** | Native `AkServer.java` + inti `shared/ak-core.js` (Node/SQLite di HP). Panel START/STOP, status, IP lokal, port, jumlah HP, QR pairing ber-IP LAN, diagnosa koneksi, penemuan server otomatis (UDP 8788). |
| 4 | Workspace privat + undangan + persetujuan + keluarkan anggota | **Selesai** | Room ID + PIN (di-hash) + kode undangan sekali pakai; tanpa undangan ditolak 403; kelola anggota, cabut perangkat, rotasi PIN. |
| 5 | Scanner: 7 format, form setelah pindai, **tanpa harga**, kirim hanya jika valid | **Selesai (baru di v1.9)** | `akScanFormBuka()` — form dengan barcode otomatis, nama & stok wajib, kategori/catatan opsional, **tanpa kolom harga**. Tombol KIRIM hanya aktif saat valid. Data nama/stok/kategori ikut ke Scan Inbox. |
| 6 | Dashboard Operator: terima isian, periksa, setujui/tolak beralasan, jangan timpa stok | **Selesai (baru di v1.9)** | `POST /api/scans/:id/approve` & `/reject`. Approve memakai transaksi `BEGIN IMMEDIATE`: barang baru → stok awal; barang lama → **penyesuaian delta** (12 + 5 = 17), bukan menimpa. Setiap delta masuk `stock_log`. Tolak wajib alasan, tidak membuat barang. |
| 7 | Chat grup & pribadi realtime, status, kartu barcode | **Sudah ada, dipertahankan** | Grup "Tim" otomatis, DM, realtime WebSocket, terkirim/dibaca, timestamp, identitas, online, riwayat SQLite, kartu barcode interaktif, hanya anggota workspace. |
| 8 | Struktur DB lengkap, validasi, transaksi, isolasi, backup | **Selesai** | 13 tabel (`meta, workspaces, users, devices, sessions, invites, items, stock_log, scans, rooms, room_members, messages, message_reads, audit`), kolom baru pada `scans`, isolasi `workspace_id`, backup/restore JSON, tidak ada password plaintext. |
| 9 | UI/UX menyeluruh, responsif, satu tangan | **Sebagian + perbaikan nyata** | Layar Scanner diberi langkah 1-2-3, tombol & label diperbaiki, spasi/radius konsisten pada layar baru; palet gelap mencakup semua kartu/input/dialog. Perombakan besar tidak dilakukan agar fitur lama (Keuangan, Sholat, Agenda, PKL, Catatan, Beranda, Profil) tidak rusak. |
| 10 | Tema Light/Dark/System, tersimpan, kontras aman | **Selesai (baru di v1.9)** | Pilihan di **Pengaturan → Tema Tampilan**, disimpan di `localStorage`, `html.dark` diterapkan sebelum konten tampil, system mengikuti `prefers-color-scheme` dan berubah otomatis. |
| 11 | Logo resmi utuh | **Sudah ada sejak v1.8** | Sumber tunggal → 20 PNG ikon + adaptive 2,25× + splash/login/tentang/profil dengan `object-contain`. Tidak diubah di v1.9. |
| 12 | Uji end-to-end 3 HP | **Otomatis lulus, uji fisik belum** | Suite otomatis: **58 cek web + 52 cek server = 110 lulus, 0 gagal**. Uji 3 HP fisik, hotspot, dan tanpa internet hanya bisa dilakukan di perangkat nyata — lihat §5. |
| 13 | Laporan akhir | **Dokumen ini** | Lihat §2–§6. |

---

## 2. File ditambah

| Berkas | Isi |
|---|---|
| `www/bcrypt.js` | Hasil salin otomatis `node_modules/bcryptjs/umd/index.js` (UMD, global `bcrypt`) — dibuat `scripts/prepare-web.js`, tidak diedit tangan |
| `docs/LAPORAN-v1.9.md` | Laporan ini |

## 3. File diperbaiki

| Berkas | Perubahan |
|---|---|
| `shared/ak-crypto.js` | `hashPassword` → **bcrypt cost 10**; `verifyPassword` sadar `$2` + fallback PBKDF2 untuk DB lama; `needsRehash()`, `bcryptReady()`, `passwordProblem()`, `SESSION_TTL` |
| `shared/ak-core.js` | Migrasi 6 kolom `scans` (`scan_name, stock_qty, category, reject_reason, approved_by, approved_at`); `insertScan` menerima nama/stok/kategori + validasi (nama ≥ 2, stok 0–1.000.000, nama & stok wajib bila form dikirim); `publicScan` mengirim field baru; `setScanStatus` mendukung `rejected`; **`approveScan()`** (transaksi, stok delta, `stock_log`, audit); **`rejectScan()`**; login menaikkan hash lama ke bcrypt; route `POST /api/scans/:id/approve` & `/reject` |
| `www-src/market.js` | **Form Scanner** (`akScanFormBuka`, `akScanFormValidasi`, `akScanFormKirim`), alur pindai → form (kamera berhenti otomatis), isian ikut antrean offline; **kartu scan Operator**: isian Scanner + data sebelumnya, tombol **Setujui & Simpan** / **Tolak** (dengan alasan) / Chat; harga hanya muncul di sisi Operator; `akNotify` aman saat halaman ditutup |
| `www-src/team-views.html` | Layar Scanner: langkah 1-2-3, label "Semua barcode produk diterima", tombol manual "Lanjut", penjelasan tanpa harga |
| `www-src/index.html` | Blok CSS tema `#ak-theme-style`, skrip tema (terapkan sebelum render, simpan pilihan, ikuti sistem), kartu **Tema Tampilan** + `renderThemePicker()`, penjaga `notify()` |
| `tailwind.config.js` | `darkMode: 'class'` |
| `scripts/prepare-web.js` | Menyalin `bcrypt.js` (mencari `dist/bcrypt.js` lalu `umd/index.js`, gagal keras bila tidak ada) |
| `scripts/test-web.js` | Uji form scan (wajib, tanpa harga, tombol terkunci), setujui/tolak (stok tidak ditimpa), tema 3 mode. **56 → 58 cek** |
| `scripts/test-server.js` | Uji isian form ke inbox, larangan Scanner approve/reject, approve barang baru, delta stok (12 → 17), tolak beralasan, hash bcrypt. **47 → 52 cek** |
| `scripts/apply-native.py` | versionCode 12 / versionName 1.9.0 saat `cap sync` |
| `package.json`, `package-lock.json` | Versi 1.9.0 + dependensi `bcryptjs` |
| `docs/TIM-LOKAL.md` | §6b form scan baru, §7 alur kerja, **§8b Tema Terang/Gelap/Sistem** |

---

## 4. Fitur yang teruji (otomatis)

```bash
npm install                 # sekali; butuh bcryptjs
node scripts/prepare-web.js
node scripts/test-web.js    # 58 pemeriksaan
node scripts/test-server.js # 52 pemeriksaan
```

Hasil terakhir: **58/58 web, 52/52 server**. Yang relevan dengan v1.9:

* Password tersimpan `$2b$10$…` (60 karakter), bukan plaintext; PIN ruang juga ter-hash.
* Login salah 3× → **429**; token & perangkat bisa dicabut.
* Owner membuat Scanner; **Operator hanya boleh membuat SCANNER** (OPERATOR ditolak 403).
* Scan dari HP Scanner mengirim `name`, `stock`, `category`, `note` → tampil di Scan Inbox
  beserta nama scanner & waktu; barang belum terdaftar tetap diterima (`item: null`).
* **Scanner tidak bisa approve/reject** (403).
* Approve barang baru: nama wajib, stok 12 tersimpan, harga jual dari Operator tersimpan.
* Approve ulang: `stockAdjust: 5` → stok **12 → 17** (bukan 5), riwayat stok mencatat
  delta 5 / sebelum 12 / sesudah 17; approve tanpa penyesuaian → stok tetap 17.
* Tolak: status `rejected` + alasan tersimpan, tidak membuat barang, tidak bisa disetujui lagi (409).
* Tema: 3 mode, tersimpan di `localStorage`, kelas `dark` dipasang/dilepas, CSS gelap
  menutup `body`, kartu, teks, border, input, navigasi, sheet.
* Form Scanner: tombol KIRIM mati saat nama kosong, stok kosong, atau stok negatif;
  aktif saat nama + stok valid; **tidak ada teks "harga" di form Scanner**.

---

## 5. Yang belum bisa diuji di sini (jujur)

Sandbox ini tidak punya JDK/Android SDK dan tidak punya HP fisik. Karena itu:

1. **Uji 3 HP lewat router / hotspot / tanpa internet** — belum dilakukan pada perangkat nyata.
   Yang bisa dibuktikan: logika server (Node/SQLite identik dengan `ak-core.js` di HP),
   penemuan server, QR pairing, dan klien WebView berjalan di suite otomatis.
2. **APK hasil build** — diverifikasi lewat GitHub Actions (compile + artefak + sha256),
   bukan instalasi di HP.
3. **Peringatan sistem tema Android** — `prefers-color-scheme` disimulasikan di pengujian;
   perubahan otomatis saat HP masuk mode malam mengikuti API WebView standar.

Langkah uji manual yang disarankan ada di `docs/TIM-LOKAL.md` §9b (diperbarui untuk alur form).

---

## 6. Cara menjalankan server

### A. Di HP Operator (mode utama, tanpa internet)

1. Buka aplikasi → **Pengaturan → Panel Server** (juga ada di layar Toko).
2. Ketuk **START**: server native menyala, port **8787**, IP lokal muncul otomatis
   (mis. `192.168.1.5:8787`), status **RUNNING**, jumlah HP terhubung bertambah.
3. Room ID dibuat otomatis; PIN bisa dilihat/di-rotasi di **Pengaturan Keamanan → PIN Ruang**.
4. **Tampilkan QR Pairing HP Scanner** → HP Scanner memindai QR (alamat + Room ID + PIN +
   undangan) atau menekan **Cari Server Otomatis**.
5. **STOP** mematikan server sungguhan (bukan tombol hiasan).

### B. Di komputer (opsional)

```bash
npm install
node server/ak-server.js            # http://0.0.0.0:8787, data di ./data/amanahku.db
# atau port lain:
PORT=9000 node server/ak-server.js
```

HP Scanner diarahkan ke `http://IP-KOMPUTER:8787` (tombol **Ubah** di layar Masuk).

---

## 7. Cara build APK

### A. Lewat GitHub Actions (tanpa PC)

1. Push ke branch ini → workflow berjalan (Node 22 wajib untuk `node:sqlite`).
2. Unduh artefak **AmanahKu-release.apk** dari tab Actions (branch `ci-artifact` berisi
   APK + `SHA256SUMS.txt`), lalu verifikasi:
   `sha256sum -c SHA256SUMS.txt`.

### B. Lewat komputer sendiri

```bash
npm install
node scripts/prepare-web.js
npx cap sync android
python3 scripts/apply-native.py      # versi 1.9.0 / versionCode 12, ikon, splash, signing
cd android && ./gradlew assembleRelease
# hasil: android/app/build/outputs/apk/release/app-release.apk
```

Prasyarat: JDK 17, Android SDK 34. Signing memakai keystore yang sudah ada
(`android/keystore/`), tidak diubah pada rilis ini.

---

## 8. Hasil build APK (terverifikasi)

| Item | Hasil |
|---|---|
| Workflow | `47139626316` — **success** (branch `arena/a7da8f06-apk-harian`, commit `6106387`) |
| Uji web | 58 lulus / 0 gagal |
| Uji server | 52 lulus / 0 gagal |
| Unit test native | 24 lulus (AlarmManager, notifikasi, suara, reboot, tunda/matikan, PDF, cadangan) |
| APK rilis | `AmanahKu-release.apk` — **7.803.243 byte** |
| SHA-256 | `68773834e870519717598871bbda692d414d933b8f0385cb65ff63c03c9b2a81` |
| Verifikasi | `sha256sum -c SHA256SUMS.txt` → **OK** (branch `ci-artifact`) |
| Tanda tangan | sidik jari sertifikat sama dengan rilis sebelumnya (APK bisa menimpa versi lama) |

Catatan: percobaan pertama gagal karena runner tidak bisa mengunduh dependensi Gradle
(`kotlin-stdlib-jdk8:1.9.0`) — gangguan jaringan, bukan kode. Setelah dijalankan ulang,
seluruh tahap lulus.

---

## 9. Catatan kompatibilitas

* **Tidak ada menu/fitur lama yang dihapus.** Keuangan, Sholat, Agenda, PKL, Catatan,
  Beranda, Profil, tabungan, adzan native, PDF, foto, alarm, cadangan JSON, ikon & signing
  tetap seperti v1.8.0.
* Database lama **dimigrasikan otomatis** (kolom `scans` ditambah bila belum ada; hash
  password lama tetap bisa dipakai lalu dinaikkan ke bcrypt saat login).
* Struktur navigasi bawah tidak berubah; semua layar tim tetap di tempatnya.
