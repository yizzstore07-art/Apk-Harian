SyarifWorkspace-debug.apk
========================
Paket            : com.syarif.workspace
Versi            : 1.2 (versionCode 3)
Ukuran           : 9.329.865 byte (8,9 MB)
SHA-256          : 9e862a775085d53064a414cb6ec4665d34c26ff78e9a689d22759398ff3c5951
Build            : GitHub Actions run 46993614939 (workflow "Build APK"), dihasilkan dari commit branch
                   arena/f547f01e-apk-harian; semua unit test native (19) + pemeriksaan web (24) lulus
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
- Tab PKL: jurnal harian + identitas PKL, rekap otomatis, lalu "Simpan PDF"
  (dialog cetak Android -> pilih "Simpan sebagai PDF"; hasil: Laporan-PKL-<nama>-<tanggal>.pdf).
- Foto profil: ketuk avatar di kartu profil -> pilih foto (otomatis dikecilkan, tetap tersimpan).
- Tab Catatan: judul, isi, tag, sematkan, dan pencarian.
- Pengingat waktu sholat memakai suara azan (res/raw/adzan.mp3) yang tertanam di app.

Catatan: APK ini bersifat debug (dapat dipasang langsung). Untuk Play Store perlu build release
dengan keystore sendiri (`./gradlew assembleRelease` + signingConfig).
