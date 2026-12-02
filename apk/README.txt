SyarifWorkspace-debug.apk
========================
Paket            : com.syarif.workspace
Versi            : 1.0 (versionCode 1)
Ukuran           : 9.326.249 byte (8,9 MB)
SHA-256          : 204d858357788f616a719216748cafaef8b21f03f27e3a25b07518b8e044d76c
Build            : GitHub Actions run 46986626741 (workflow "Build APK"), dihasilkan dari commit branch
                   arena/f547f01e-apk-harian; semua unit test native (17) + pemeriksaan web (23) lulus
                   sebelum APK dibuat.

Cara pasang:
1. Kirim file ini ke HP (WhatsApp/Drive/kabel) atau unduh dari branch `ci-artifact`.
2. Buka file -> "Instal" -> izinkan "Instal dari sumber tidak dikenal" bila diminta.
   (Debug build tidak ditandatangani dengan kunci Play, jadi Play Protect bisa memperingatkan;
   pilih "Tetap instal".)
3. Setelah terbuka, ikuti PERMISSIONS.md: notifikasi -> "Alarm & pengingat" -> baterai tanpa batas.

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
