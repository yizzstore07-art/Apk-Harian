SyarifWorkspace-debug.apk
========================
Paket            : com.syarif.workspace
Versi            : 1.0 (versionCode 1)
Ukuran           : 6.614.939 byte (6,3 MB)
SHA-256          : 1bc76a158ac80cb26ff01d8070bc6f09a321a09e24812a39676c8f97d8ca5a93
Build            : GitHub Actions run 46910114399 (workflow "Build APK"), dihasilkan dari commit branch
                   arena/f547f01e-apk-harian; semua unit test native (14) lulus sebelum APK dibuat.

Cara pasang:
1. Kirim file ini ke HP (WhatsApp/Drive/kabel) atau unduh dari branch `ci-artifact`.
2. Buka file -> "Instal" -> izinkan "Instal dari sumber tidak dikenal" bila diminta.
   (Debug build tidak ditandatangani dengan kunci Play, jadi Play Protect bisa memperingatkan;
   pilih "Tetap instal".)
3. Setelah terbuka, ikuti PERMISSIONS.md: notifikasi -> "Alarm & pengingat" -> baterai tanpa batas.

Catatan: APK ini bersifat debug (dapat dipasang langsung). Untuk Play Store perlu build release
dengan keystore sendiri (`./gradlew assembleRelease` + signingConfig).
