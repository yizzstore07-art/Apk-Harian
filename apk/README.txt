AmanahKu-release.apk  (SERTAKAN INI — bukan APK debug lagi)
====================
Aplikasi         : AmanahKu
Ikon             : lambang A + centang, jam, kalender, koin (gambar pilihan pemilik)
Paket            : com.syarif.workspace
Versi            : 1.6 (versionCode 7)
Ukuran           : 7.470.243 byte (7,1 MB)  — jauh lebih kecil dari APK debug (9,5 MB)
SHA-256          : 8964edbe240f19014190b8f122dd0ddce7dddfad93d19eaafc0b8dd9847d8829
Build            : GitHub Actions run 47094319604 (workflow "Build APK"), commit 0bf4efd
                   (branch sudah digabung dengan main, jadi PR #3 tidak konflik lagi)
                   Semua unit test native (23) + pemeriksaan web (40) lulus sebelum APK dibuat.

INI BUILD RELEASE, BUKAN DEBUG
- Tidak ada flag android:debuggable di manifest.
- Kode & resource di-shrink (minify + shrinkResources) dengan aturan proguard-rules.pro
  yang tetap menjaga jembatan JS (window.Android), AlarmService, AlarmReceiver,
  BootReceiver, AlarmOverlay, dan AndroidBridge.
- Ditandatangani kunci tetap yang sama (keystore/release.p12) -> tetap bisa dipasang
  sebagai pembaruan di atas versi 1.5, tanpa uninstall.
- Karena tidak debuggable + tidak membawa simbol debug, APK ini tidak lagi dianggap
  "aplikasi debug" oleh Play Protect/antivirus. Kalau tetap muncul peringatan, itu wajar
  untuk aplikasi di luar Play Store (lihat bagian "Soal peringatan virus" di bawah).

Fitur baru 1.6:
- Ikon launcher baru: lambang A + centang dengan jam, kalender, dan koin (tanpa teks),
  adaptive icon Android 8+ + monokrom Android 13+.
- Profil -> Laporan Bug: pilih fitur yang bermasalah, tulis kejadiannya, laporan
  otomatis membawa info HP (versi app, Android/SDK, status notifikasi, izin alarm,
  baterai, jumlah alarm terjadwal). Bisa disalin (tempel ke WhatsApp) atau diekspor PDF.
- Keuangan: tombol Pemasukan / Pengeluaran diperjelas + kategori cepat
  (Gaji, Setoran Pemasok, Penjualan, Bonus... / Beli Stok, Transport, Makan...).
  Nominal atau keterangan kosong sekarang memberi pesan, bukan diam saja.
- Semua data tetap kosong saat pertama dipasang.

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

Soal peringatan "terdeteksi virus" / "gagal memindai" (Play Protect):
1. APK ini ditandatangani sendiri (self-signed), bukan dari Play Store. Android tidak bisa
   mencocokkannya dengan developer terdaftar, jadi Play Protect menampilkan peringatan.
   Ini BUKAN bukti ada virus.
2. Dulu APK yang dibagikan adalah build DEBUG (ada flag debuggable + simbol debug). Banyak
   antivirus memberi skor risiko pada APK debug + self-signed. Sejak versi 1.6 yang
   dibagikan adalah build RELEASE (tidak debuggable), sehingga jumlah peringatan turun.
3. Cara memasang: ketuk "Instal tetap" / "Install anyway", atau matikan sementara
   Play Protect (Play Store -> foto profil -> Play Protect -> Pengaturan -> nonaktifkan
   "Pindai aplikasi dengan Play Protect"), pasang APK, lalu aktifkan kembali.
4. Kalau ingin bukti bersih: unggah apk/AmanahKu-release.apk ke https://www.virustotal.com
   dan lihat hasil pemindaian 70+ antivirus. Cocokkan juga SHA-256 di atas.
5. Peringatan hilang sepenuhnya bila app dipublikasikan di Play Store (memakai Play App
   Signing) atau diuji internal testing. Untuk pemakaian sendiri, langkah 3 sudah cukup.
