# Syarif Workspace / AmanahKu — APK Android (Capacitor 6 + Java native)

Aplikasi hasil pembungkusan HTML asli (`www-src/index.html`) menjadi APK Android yang **100% offline**.
Desain dan alur kerja HTML tetap sama. Perubahan yang dilakukan:

1. Aset CDN (Tailwind & Google Fonts) diganti aset lokal → UI benar saat offline.
2. Jembatan native `window.Android` untuk alarm (AlarmManager + foreground service).
3. **Fitur daring dihapus** (versi offline): Asisten AI Gemini + API key, jadwal sholat daring
   (`api.aladhan.com`, `nominatim`), streaming adzan (islamcan / qurancentral), dan deteksi lokasi GPS.
   Jadwal sholat tetap ada dari data kota bawaan + perhitungan astronomi lokal (Kemenag RI),
   dan suara adzan tetap ada dari `adzan.mp3` / nada offline di dalam app.

| Item | Nilai |
|---|---|
| Paket | `com.syarif.workspace` |
| Nama aplikasi | Syarif Workspace |
| Capacitor | 6.2.4 (Android) |
| compileSdk / targetSdk / minSdk | 34 / 34 / 22 |
| APK debug | `apk/SyarifWorkspace-debug.apk` (6,3 MB) |
| SHA-256 APK | `ed55a203b5d523f29d11e58abe056b8eec8f51859b55208594ac29cde5f24bbe` |
| Build CI | GitHub Actions → artifact `SyarifWorkspace-debug-apk`, salinan juga di branch `ci-artifact` |

## Isi repositori

```
www-src/index.html            HTML asli (satu-satunya sumber tampilan) + font lokal di www-src/fonts/
scripts/prepare-web.js        menyiapkan www/ : Tailwind dikompilasi lokal, font lokal, jembatan native
scripts/apply-native.py       menyalin kode native + izin/receiver/service ke proyek android/
scripts/test-web.js           19 pemeriksaan integrasi HTML <-> native + offline (Node + jsdom)
native/java/...               kode native Java (alarm, service, bridge, boot receiver)
native/res/raw/adzan.mp3      suara adzan (2,5 MB)
native/res/raw/alarm.mp3      nada alarm kegiatan (9 detik, diputar berulang)
native/test/...               14 unit test native (Robolectric): AlarmManager, notifikasi, suara, reboot
.github/workflows/build-apk.yml  build APK + jalankan semua tes
TESTING.md                    cara uji + hasil apa adanya (termasuk yang belum bisa diuji di sini)
PERMISSIONS.md                petunjuk izin yang wajib diberikan setelah instal
```

## Cara membuat APK

**Otomatis (tanpa PC):** buka tab **Actions → Build APK → Run workflow** (atau push ke `main`/`arena/**`).
Setelah selesai, unduh artifact `SyarifWorkspace-debug-apk`, atau ambil dari branch `ci-artifact`
(`SyarifWorkspace-debug.apk` + `SHA256SUMS.txt`).

**Di PC:**

```bash
npm ci
node scripts/prepare-web.js      # www/ + tailwind.css lokal
node scripts/test-web.js         # uji integrasi web
npx cap sync android
python3 scripts/apply-native.py  # izin, receiver, service, window.Android, unit test
cd android && ./gradlew :app:testDebugUnitTest assembleDebug
# hasil: android/app/build/outputs/apk/debug/app-debug.apk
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

## Data & penyimpanan

- Semua data (keuangan, tabungan, agenda, pengaturan) tetap di `localStorage` key
  `syarif_workspace_v2` di dalam WebView app — sama seperti HTML asli, dan tidak dihapus saat app ditutup.
- Tidak ada API key atau kredensial apa pun di dalam app. Kunci lama di
  `localStorage['amanahku_gemini_key_v1']` otomatis dihapus saat app dibuka.
- Tidak ada permintaan jaringan sama sekali (0 URL, 0 `fetch()`), jadi seluruh fitur berjalan
  dengan internet mati / mode pesawat.

## Izin wajib setelah instal

Lihat **[PERMISSIONS.md](PERMISSIONS.md)**. Singkatnya: buka **Pengaturan (ikon gerigi)**, ketuk
**Aktifkan** berulang sampai notifikasi, "Alarm & pengingat", dan "Baterai: Tidak dibatasi" aktif;
di HP Xiaomi/Oppo/Vivo/Samsung tambahkan **Autostart** dan kunci app di Recent Apps.

## Pengujian

Lihat **[TESTING.md](TESTING.md)** — berisi perintah tes otomatis yang sudah dijalankan beserta
hasilnya, dan daftar pengujian yang **harus** dilakukan di HP (tidak bisa dijalankan di lingkungan build).
