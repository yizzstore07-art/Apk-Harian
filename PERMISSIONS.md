# Petunjuk Izin — Syarif Workspace

Alarm hanya bisa berbunyi tepat waktu, di layar kunci, dan setelah HP reboot bila izin berikut
diberikan. Semuanya bisa dibuka dari dalam app: **ikon gerigi (Pengaturan)** → bagian
**Notifikasi Android / Browser** dan tombol **Izin Alarm & Pengingat** / **Baterai Tanpa Batas**.

## 1. Notifikasi (wajib, Android 13+)

- Saat pertama app dibuka, Android menanyakan **"Izinkan Syarif Workspace mengirim notifikasi?"** → pilih **Izinkan**.
- Bila sudah tertolak: **Pengaturan app → Notifikasi** → nyalakan.
- Di app: **Pengaturan → Aktifkan** (tombol ini meminta izin notifikasi, lalu lanjut ke izin alarm).

Tanpa izin ini alarm tetap berbunyi tetapi tidak ada notifikasi/tombol Tunda–Matikan yang tampil.

## 2. Alarm & pengingat / exact alarm (wajib, Android 12+)

- **Pengaturan → Izin Alarm & Pengingat** → halaman **"Alarm & pengingat"** → aktifkan
  **"Izinkan menyetel alarm & pengingat"** untuk Syarif Workspace.
- Ini yang membuat `setExactAndAllowWhileIdle` benar-benar tepat waktu (tanpa ini sistem
  menggeser alarm beberapa menit, terutama saat Hemat Baterai aktif).

## 3. Baterai tanpa batas (sangat disarankan)

- **Pengaturan → Baterai Tanpa Batas** → pilih **Tidak dibatasi / Unrestricted**.
- Mencegah sistem mematikan foreground service suara saat layar mati.

## 4. Xiaomi / Redmi / POCO (MIUI, HyperOS)

1. **Keamanan → Izin → Autostart** → aktifkan Syarif Workspace.
2. **Pengaturan app → Baterai → Tanpa batasan**.
3. Buka **Recent Apps** → tahan kartu Syarif Workspace → ikon **kunci**.
4. **Pengaturan → Notifikasi → Syarif Workspace** → aktifkan **Notifikasi layar kunci** & **Pop-up**.

## 5. Oppo / Realme / Vivo / OnePlus (ColorOS, Funtouch)

1. **Pengaturan → Baterai → Optimasi baterai** → Syarif Workspace → **Jangan optimalkan**.
2. **Pengaturan → Aplikasi → Syarif Workspace → Izin** → aktifkan **Alarm & pengingat**.
3. **Autostart / Izin latar belakang** → aktifkan.

## 6. Samsung (One UI)

1. **Pengaturan → Baterai → Batas penggunaan latar belakang** → **Aplikasi yang tidak pernah tidur**
   → tambahkan Syarif Workspace.
2. **Pengaturan → Aplikasi → Syarif Workspace → Baterai** → **Tidak dibatasi**.

## 7. Layar kunci & mode Jangan Ganggu

- Agar alarm tampil penuh di layar kunci, izinkan **"Aplikasi ini dapat muncul di atas layar kunci"**
  (bila ada di pengaturan HP) — app sudah menyetel `showWhenLocked` + `turnScreenOn`.
- Bila **Jangan Ganggu** aktif, channel *Alarm Kegiatan* memakai `setBypassDnd(true)`; pastikan
  DND mengizinkan **Alarm**.

## 8. Suara alarm HP

- Volume **Alarm** (bukan volume media) harus > 0: tekan tombol volume → ikon lonceng → naikkan.
- Suara adzan memakai `res/raw/adzan.mp3` dan alarm kegiatan `res/raw/alarm.mp3`, diputar
  lewat stream `USAGE_ALARM` sehingga tetap berbunyi walau HP dalam mode senyap/getar.

## Izin yang tertanam di APK (AndroidManifest)

```
POST_NOTIFICATIONS, SCHEDULE_EXACT_ALARM, USE_EXACT_ALARM, RECEIVE_BOOT_COMPLETED,
FOREGROUND_SERVICE, FOREGROUND_SERVICE_MEDIA_PLAYBACK, WAKE_LOCK, VIBRATE,
USE_FULL_SCREEN_INTENT, REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
ACCESS_COARSE_LOCATION, ACCESS_FINE_LOCATION (jadwal sholat GPS, opsional), INTERNET
```

`POST_NOTIFICATIONS` dan lokasi diminta saat dipakai; sisanya izin khusus yang diberikan lewat
halaman pengaturan Android (tombol di app membuka halaman yang tepat).

## Cek cepat status izin

Buka app → **Pengaturan** → baris di bawah "Notifikasi Android / Browser" menampilkan:

```
Notifikasi: AKTIF · Alarm & pengingat: AKTIF · Baterai tanpa batas: AKTIF · 12 alarm terjadwal
```

Hijau = semua siap; kuning = masih ada yang belum diberikan (ketuk tombol di bawahnya).
