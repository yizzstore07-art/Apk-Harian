SyarifWorkspace-debug.apk
========================
Paket            : com.syarif.workspace
Versi            : 1.0 (versionCode 1)
Ukuran           : 6.605.642 byte (6,3 MB)
SHA-256          : 564e7e9ef2cd1ed574fe41b5b64a8b1acd6156d29ebc8ca9461480e9f8d2315f
Build            : GitHub Actions run 46978546786 (workflow "Build APK"), dihasilkan dari commit branch
                   arena/f547f01e-apk-harian; semua unit test native (14) lulus sebelum APK dibuat.

Cara pasang:
1. Kirim file ini ke HP (WhatsApp/Drive/kabel) atau unduh dari branch `ci-artifact`.
2. Buka file -> "Instal" -> izinkan "Instal dari sumber tidak dikenal" bila diminta.
   (Debug build tidak ditandatangani dengan kunci Play, jadi Play Protect bisa memperingatkan;
   pilih "Tetap instal".)
3. Setelah terbuka, ikuti PERMISSIONS.md: notifikasi -> "Alarm & pengingat" -> baterai tanpa batas.

Versi ini 100% offline: tanpa Asisten AI/Gemini, tanpa API key, tanpa jadwal sholat daring,
tanpa streaming adzan, tanpa GPS. Jadwal sholat dari data kota + astronomi lokal,
adzan dari file di dalam app.

Catatan: APK ini bersifat debug (dapat dipasang langsung). Untuk Play Store perlu build release
dengan keystore sendiri (`./gradlew assembleRelease` + signingConfig).
