# Pengujian — apa yang sudah dijalankan, apa yang belum

## Ringkasan jujur

| # | Pengujian yang diminta | Status di sini | Bukti / cara verifikasi |
|---|---|---|---|
| 1 | Alarm kegiatan 1 menit ke depan, app ditutup, layar terkunci → notifikasi + suara | **Logika terverifikasi otomatis; perilaku fisik belum** | Unit test `alarmBerbunyi_…` (service dipanggil AlarmReceiver, `MediaPlayer` benar-benar `start()`, notifikasi `CATEGORY_ALARM` + full-screen + 2 aksi). Bunyi di speaker & tampil di layar kunci **harus dicek di HP** (lihat langkah A). |
| 2 | Tombol **Tunda 5 menit** dan **Matikan** berfungsi | **Terverifikasi otomatis** | `aksiTunda5Menit_…` (alarm baru ±5 menit), `aksiMatikan_…` (suara berhenti, notifikasi hilang), `aksiTunda_tidakHilangSaatHtmlSinkronisasiLagi`. |
| 3 | Alarm tetap jalan setelah reboot | **Logika terverifikasi otomatis; reboot nyata belum** | `bootReceiver_memasangUlangSetelahReboot`, `bootReceiver_menanganiTimeSetDanTimezoneChanged`, `appDibuka_memasangUlangJadwalTersimpan`. Jadwal disimpan di *device-protected storage* agar terbaca saat `LOCKED_BOOT_COMPLETED`. Reboot HP nyata **harus dicek** (langkah C). |
| 4 | Alarm adzan berbunyi tepat waktu | **Logika terverifikasi otomatis; waktu nyata belum** | `alarmAdzan_memakaiChannelAdzanDanSuaraAdzan` (channel adzan, `res/raw/adzan.mp3`, tanpa tombol tunda), `syncAlarms_memasangExactAlarmAllowWhileIdle` (memakai `setExactAndAllowWhileIdle`). Ketepatan waktu di HP **harus dicek** (langkah D). |
| 5 | Alarm jalan saat internet mati | **Terverifikasi otomatis** | Uji web `Tidak ada fitur yang butuh internet` (0 URL jaringan, 0 `fetch()`, 0 GPS di halaman), `HTML tidak memuat Tailwind CDN / Google Fonts`, `Jadwal sholat tetap tampil dari data lokal`, `Tanpa internet halaman tetap berjalan`. Alarm native memakai `AlarmManager` (tanpa jaringan). Uji mode pesawat di HP: langkah E. |
| 6 | Data keuangan, tabungan, agenda, pengaturan tetap ada setelah app ditutup & dibuka | **Terverifikasi otomatis (simulasi reload)** | Uji web `Persistence: …` (2 pemeriksaan): data ditulis ke `localStorage['syarif_workspace_v2']` dan setelah halaman dibuat ulang dengan storage yang sama semua data kembali. Uji dengan app benar-benar ditutup di HP: langkah F. |

**Kenapa tidak bisa diuji di perangkat dari sini:** lingkungan kerja ini tidak punya Android SDK,
emulator, maupun `/dev/kvm` (virtualisasi), dan tidak ada HP yang terhubung. Kompilasi Gradle
dijalankan di runner GitHub Actions (Ubuntu + JDK 17 + Android SDK 34). Karena itu semua pengujian
di atas adalah **eksekusi nyata** dari kode: 14 unit test native di JVM (Robolectric menyimulasikan
`AlarmManager`, `NotificationManager`, `BroadcastReceiver`, `MediaPlayer`) dan 19 pemeriksaan
integrasi HTML di Node/jsdom. Yang **tidak** bisa dibuktikan otomatis: suara keluar dari speaker,
notifikasi tampil di layar kunci HP tertentu, dan reboot perangkat fisik.

## Hasil eksekusi terakhir

Workflow `Build APK` (GitHub Actions) run `46911047333`, commit `2a9a6ac` branch `arena/f547f01e-apk-harian`
(APK final di `apk/SyarifWorkspace-debug.apk`, SHA-256 `ed55a203...f24bbe`):

```
node scripts/prepare-web.js     → www/ siap: 186 KB HTML, 25 KB CSS (tailwind lokal)
node scripts/test-web.js        → Total 19 pemeriksaan web, 0 gagal
:app:testDebugUnitTest          → com.syarif.workspace.AlarmFlowTest: tests=14 failures=0 errors=0
                                  com.getcapacitor.myapp.ExampleUnitTest: tests=1 failures=0
./gradlew assembleDebug         → app-debug.apk (6,6 MB) + SHA-256
Isi APK diverifikasi: package com.syarif.workspace, targetSdk 34,
  izin: POST_NOTIFICATIONS / SCHEDULE_EXACT_ALARM / USE_EXACT_ALARM /
  RECEIVE_BOOT_COMPLETED / FOREGROUND_SERVICE / FOREGROUND_SERVICE_MEDIA_PLAYBACK / WAKE_LOCK /
  VIBRATE / USE_FULL_SCREEN_INTENT / REQUEST_IGNORE_BATTERY_OPTIMIZATIONS / INTERNET
  (izin lokasi GPS sudah dihapus),
  assets/public/index.html di dalam APK: 0 `fetch(`, 0 `http`, tanpa chat AI,
  service AlarmService (mediaPlayback), receiver AlarmReceiver + BootReceiver,
  res/raw/adzan.mp3 + res/raw/alarm.mp3, assets/public/index.html + tailwind.css + font.
```

Daftar 14 unit test native (`native/test/.../AlarmFlowTest.java`):

```
[LULUS] syncAlarms_memasangExactAlarmAllowWhileIdle
[LULUS] syncAlarms_melewatiJadwalYangSudahLewat
[LULUS] syncAlarms_membatalkanSeluruhJadwalLama
[LULUS] syncAlarms_jsonRusakTidakMerusakJadwal
[LULUS] bootReceiver_memasangUlangSetelahReboot
[LULUS] bootReceiver_menanganiTimeSetDanTimezoneChanged
[LULUS] alarmBerbunyi_memutarSuaraDanMenampilkanNotifikasiDenganAksi
[LULUS] alarmAdzan_memakaiChannelAdzanDanSuaraAdzan
[LULUS] aksiTunda5Menit_memasangAlarmBaruLimaMenitKemudian
[LULUS] aksiTunda_tidakHilangSaatHtmlSinkronisasiLagi
[LULUS] aksiMatikan_menghentikanSuaraDanMenghapusNotifikasi
[LULUS] klikNotifikasi_membukaTabTerkait
[LULUS] appDibuka_memasangUlangJadwalTersimpan
[LULUS] statusIzin_danChannelDibuat
```

Daftar 19 pemeriksaan web (`scripts/test-web.js`): aset offline (3), halaman tanpa error JS,
data awal, navigasi 5 tab, alarm nyata dilewati saat native aktif, key `test-` tetap jalan,
kontrak `syncAlarms` (field + `soundType` adzan/standard), sinkronisasi mengganti seluruh jadwal,
persistence (2), **fitur AI Gemini & API key sudah dihapus**, status izin di menu Pengaturan,
`requestNotificationPermission`, `sendSystemNotification`, **0 URL jaringan / 0 fetch / 0 GPS**,
jadwal sholat dari data lokal, offline.

## Langkah uji manual di HP (wajib dilengkapi pemilik app)

Persiapan: pasang `apk/SyarifWorkspace-debug.apk`, lalu **Pengaturan → Aktifkan** sampai baris status
hijau (`Notifikasi: AKTIF · Alarm & pengingat: AKTIF · Baterai tanpa batas: AKTIF`).
Samakan zona waktu HP (WIB). Untuk melihat bukti di log:

```bash
adb logcat -c
adb logcat -s AlarmScheduler AlarmReceiver AlarmService BootReceiver ActivityManager | grep -i syarif
adb shell dumpsys alarm | grep -A3 com.syarif.workspace     # daftar alarm yang terdaftar
adb shell dumpsys notification --noredact | grep -i syarif   # notifikasi + channel
```

**A. Alarm kegiatan 1 menit (app ditutup, layar terkunci)**
1. Agenda → tambah kegiatan dengan jam = sekarang + 1 menit, pengingat **Tepat waktu**.
2. Tekan **Sinkronkan Jadwal Alarm APK** (harus muncul "N jadwal … disinkronkan").
3. Tutup app (Recent Apps → geser keluar), tekan tombol power untuk mengunci layar.
4. Tunggu 1 menit → notifikasi "Alarm Kegiatan" muncul, suara alarm berbunyi, tombol
   **Tunda 5 menit** & **Matikan** ada. (Bila layar dibiarkan mati, full-screen intent membangunkan layar.)

**B. Tunda 5 menit & Matikan**
- Ketuk **Tunda 5 menit** → suara berhenti, alarm baru muncul ±5 menit kemudian
  (cek `adb shell dumpsys alarm | grep -A3 com.syarif.workspace`).
- Munculkan alarm lagi → ketuk **Matikan** → suara berhenti dan notifikasi hilang.

**C. Reboot**
1. Pasang alarm 3–5 menit ke depan, tutup app.
2. `adb reboot` (atau restart HP), **jangan** buka app setelah boot.
3. Alarm harus tetap berbunyi. Log harus memuat `BootReceiver: reschedule karena: android.intent.action.BOOT_COMPLETED`.

**D. Adzan tepat waktu**
1. Pastikan **Alarm Adzan Waktu Sholat** aktif dan lokasi/kota benar (jadwal sholat akurat).
2. Tetapkan waktu HP 1–2 menit sebelum waktu sholat (Subuh/Dzuhur/Maghrib), kunci layar.
3. Saat waktu tiba: notifikasi channel **Alarm Adzan** + suara adzan (`adzan.mp3`) penuh.
   Uji cepat suara tanpa menunggu: **Pengaturan → Tes Adzan Sholat** (diputar JS, khusus tombol tes).

**E. Internet mati**
Aktifkan mode pesawat → buka app (semua tab & jadwal sholat harus tetap tampil) → buat alarm 1 menit
→ tutup app → alarm tetap berbunyi. Tidak ada halaman/aset yang gagal dimuat karena app tidak
memakai jaringan sama sekali.

**F. Data tetap ada**
Isi 1 transaksi, 1 tabungan, 1 agenda, ubah 1 pengaturan → `adb shell am force-stop com.syarif.workspace`
→ buka lagi: semua data dan pengaturan masih ada.

## Yang belum / tidak bisa diverifikasi di sesi ini

- Suara benar-benar terdengar dari speaker dan pada volume alarm (butuh perangkat).
- Notifikasi tampil di layar kunci HP merek tertentu (MIUI/ColorOS/One UI punya kebijakan tambahan).
- Reboot perangkat fisik dan `LOCKED_BOOT_COMPLETED` sungguhan.
- Ketepatan waktu adzan terhadap jadwal sholat nyata (bergantung jam HP & jadwal kota yang dipilih;
  jadwal kota memakai tabel statis, sedangkan lokasi kustom memakai perhitungan astronomi lokal).
- APK release/Play Store: yang disediakan adalah **debug APK** (dapat dipasang langsung, bukan untuk Play).
