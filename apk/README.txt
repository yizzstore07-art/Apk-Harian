AmanahKu-debug.apk
=================
Aplikasi         : AmanahKu (ikon perisai emas + centang, latar teal)
Paket            : com.syarif.workspace
Versi            : 1.5 (versionCode 6)
Ukuran           : 9.512.630 byte (9,1 MB)
SHA-256          : 2ec9405a98c3b39ea6ea00c046c73d8292f9ad04ba586b05b33fdb69f66d1807
Build            : GitHub Actions run 47088484609 (workflow "Build APK"), dihasilkan dari commit branch
                   arena/f547f01e-apk-harian; semua unit test native (23) + pemeriksaan web (37) lulus
                   sebelum APK dibuat.

Fitur baru 1.5:
- Toko: 3 user (Devan & Syandi petugas, Syarif operator)
- Scan produk: kamera atau foto. Mendukung barcode batang EAN-13/EAN-8/UPC/Code-128/Code-39
  (produk seperti susu/kemasan) dan QR — decoder offline sendiri, tidak butuh Play Services
- Operator menerima/menolak kode + bisa menerima kode manual saat tanpa internet
- Saat baru dipasang semua data KOSONG (tidak ada contoh transaksi/kegiatan/tabungan/produk)
- Chat antar 3 user (butuh internet; kode ruang bisa diatur di Pengaturan)
- Perbaikan alarm: notifikasi alarm selalu muncul & tidak bisa digeser hilang,
  tombol Matikan selalu ada (di notifikasi dan di dalam app), suara/getaran berhenti
  saat dimatikan, plus tombol "Matikan Semua Alarm & Suara" di Pengaturan

Cara pasang (BACA DULU kalau muncul "Aplikasi tidak terpasang"):
1. Sejak versi 1.2, semua APK ditandatangani dengan KUNCI TETAP (keystore/release.p12),
   jadi APK baru bisa dipasang sebagai pembaruan tanpa menghapus app.
2. Kalau HP masih menyimpan versi LAMA (1.0/1.1), app lama itu bertanda tangan berbeda
   sehingga Android menolak pembaruan. Cara paling aman:
   a. Buka app lama -> Profil -> "Simpan File" (cadangan .json masuk folder Unduhan).
   b. Hapus app lama (tekan lama ikon -> Uninstall). Data lama ikut terhapus.
   c. Pasang APK ini, lalu Profil -> "Muat File" -> pilih cadangan tadi.
3. Bila belum ada app lama: cukup pasang APK ini; izinkan "Instal dari sumber tidak dikenal"
   dan, kalau Play Protect memperingatkan, pilih "Tetap instal".
4. Setelah terbuka, ikuti PERMISSIONS.md: notifikasi -> "Alarm & pengingat" -> baterai tanpa batas.

Catatan penting soal pesan galat:
- "Aplikasi tidak terpasang" / "App not installed": hampir selalu karena tanda tangan berbeda
  dengan versi yang sudah terpasang (atau app versi baru sudah ada dengan kunci lain).
  Solusi: cadangkan data -> uninstall app lama -> pasang APK ini -> pulihkan cadangan.
- "Tidak ada aplikasi untuk membuka file ini" / file tidak bisa diklik: buka lewat
  aplikasi Files/My Files lalu pilih Install, atau aktifkan "Instal aplikasi tak dikenal"
  untuk aplikasi Files di Pengaturan.
- "Diblokir Play Protect": pilih "Instal tetap" (APK ini bukan dari Play Store).

Fitur inti 100% offline: tanpa Asisten AI/Gemini, tanpa API key, tanpa jadwal sholat daring,
tanpa streaming adzan, tanpa GPS. Jadwal sholat dari data kota + astronomi lokal,
adzan dari file di dalam app.

Fitur versi ini:
- Tab PKL: jurnal harian + identitas PKL, lalu "Simpan PDF". Laporan mengikuti template
  sekolah (sampul, pengesahan, kata pengantar, daftar isi, identitas, BAB I-IV, agenda harian,
  laporan berkala, daftar hadir, jam kerja = 14 halaman A4) dan bisa disesuaikan lewat menu
  Template (bagian, kepala sekolah, logo, font, jam kerja) serta Isi Laporan (teks tiap bab).
- Foto profil: ketuk avatar di kartu profil -> pilih foto (otomatis dikecilkan, tetap tersimpan).
- Tab Catatan: judul, isi, tag, sematkan, dan pencarian.
- Pengingat waktu sholat memakai suara azan (res/raw/adzan.mp3) yang tertanam di app.

Catatan: APK ini bersifat debug (dapat dipasang langsung). Untuk Play Store perlu build release
dengan keystore sendiri (`./gradlew assembleRelease` + signingConfig).
