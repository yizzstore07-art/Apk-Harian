# Syarif Workspace — proyek Android (Capacitor + alarm native)

## Cara membuat APK (tanpa PC)
1. Buat repo GitHub baru, unggah seluruh isi folder ini (termasuk `.github`).
2. (Opsional tapi penting) taruh `adzan.mp3` dan `alarm.mp3` di `native/res/raw/`.
3. Tab **Actions → Build APK → Run workflow**. Setelah selesai, unduh artifact `SyarifWorkspace-debug-apk`.
4. Instal `app-debug.apk` (izinkan "instal dari sumber tidak dikenal").

Di PC: `npm install && node scripts/prepare-web.js && npx cap add android && python3 scripts/patch-android.py && npx cap sync android`, lalu buka `android/` di Android Studio.

## Izin setelah instal (wajib agar alarm akurat)
Buka Pengaturan di app → tombol izin notifikasi; ketuk berulang sampai semuanya diberikan:
1. Notifikasi (Android 13+)  2. Alarm & pengingat (exact alarm)  3. Baterai: Tidak dibatasi.
HP Xiaomi/Oppo/Vivo/Samsung: aktifkan juga **Autostart** dan kunci app di Recent Apps.

## Cara kerja
- HTML memanggil `window.Android.syncAlarms(json)` (hook asli di HTML-mu) → `AlarmScheduler` → `AlarmManager.setExactAndAllowWhileIdle`.
- Alarm berbunyi → `AlarmReceiver` → `AlarmService` (foreground, audio USAGE_ALARM) + notifikasi dengan Tunda 5 menit / Matikan.
- `BootReceiver` menjadwal ulang setelah reboot/ganti jam.
- Tiap sinkronisasi membatalkan jadwal lama dulu → tidak ada alarm ganda. JS tidak membunyikan alarm nyata saat native aktif.
