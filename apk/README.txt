SyarifWorkspace-debug.apk
========================
Paket            : com.syarif.workspace
Versi            : 1.3 (versionCode 4)
Ukuran           : 9.343.126 byte (8,9 MB)
SHA-256          : d0471a2e89077ab2c7ffbf4bea21fd5671e87ce159b84f49452eabf0888763c2
Build            : GitHub Actions run 46997913999 (workflow "Build APK"), dihasilkan dari commit branch
                   arena/f547f01e-apk-harian; semua unit test native (19) + pemeriksaan web (25) lulus
                   sebelum APK dibuat.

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

Versi ini 100% offline: tanpa Asisten AI/Gemini, tanpa API key, tanpa jadwal sholat daring,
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
