# Syarif Workspace / AmanahKu — APK Android (Capacitor 6 + Java native)

Aplikasi hasil pembungkusan HTML asli (`www-src/index.html`) menjadi APK Android yang **100% offline**.
Desain dan alur kerja HTML tetap sama. Perubahan yang dilakukan:

1. Aset CDN (Tailwind & Google Fonts) diganti aset lokal → UI benar saat offline.
2. Jembatan native `window.Android` untuk alarm (AlarmManager + foreground service).
3. **Fitur daring dihapus** (versi offline): Asisten AI Gemini + API key, jadwal sholat daring
   (`api.aladhan.com`, `nominatim`), streaming adzan (islamcan / qurancentral), dan deteksi lokasi GPS.
   Jadwal sholat tetap ada dari data kota bawaan + perhitungan astronomi lokal (Kemenag RI),
   dan suara adzan tetap ada dari `adzan.mp3` di dalam app.
4. **Fitur baru (versi ini):** laporan PKL (jurnal harian + identitas + rekap) dengan **ekspor PDF**
   satu tombol, **foto profil** (dikompres lalu disimpan offline), dan **catatan** (cari, tag, sematkan).
   Suara pengingat sholat memakai **azan asli** (`res/raw/adzan.mp3`).

| Item | Nilai |
|---|---|
| Paket | `com.syarif.workspace` |
| Nama aplikasi | Syarif Workspace |
| Capacitor | 6.2.4 (Android) |
| compileSdk / targetSdk / minSdk | 34 / 34 / 22 |
| APK debug | `apk/SyarifWorkspace-debug.apk` · versionCode 4 / versionName 1.3 |
| Tanda tangan | kunci tetap `keystore/release.p12` (SHA-256 sertifikat `8d6c5c6d…79a774`), dipakai untuk build debug & release |
| SHA-256 APK | `d0471a2e89077ab2c7ffbf4bea21fd5671e87ce159b84f49452eabf0888763c2` |
| Build CI | GitHub Actions → artifact `SyarifWorkspace-debug-apk`, salinan juga di branch `ci-artifact` |

## Isi repositori

```
www-src/index.html            HTML asli (satu-satunya sumber tampilan) + font lokal di www-src/fonts/
scripts/prepare-web.js        menyiapkan www/ : Tailwind dikompilasi lokal, font lokal, jembatan native
scripts/apply-native.py       menyalin kode native + izin/receiver/service ke proyek android/
scripts/test-web.js           25 pemeriksaan integrasi HTML <-> native + offline (Node + jsdom)
native/java/...               kode native Java (alarm, service, bridge, boot receiver)
native/res/raw/adzan.mp3      suara adzan (2,5 MB)
native/res/raw/alarm.mp3      nada alarm kegiatan (9 detik, diputar berulang)
native/test/...               19 unit test native (Robolectric): AlarmManager, notifikasi, suara, reboot, PDF, cadangan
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

## Fitur laporan PKL, foto profil, dan catatan

- **Laporan PKL** (tab **PKL**): isi identitas lengkap lewat tombol **Identitas** (siswa, sekolah,
  instansi, pembimbing, orang tua, foto 3×4 dari foto profil), lalu catat kegiatan harian
  (**+ Jurnal**: tanggal, divisi, jam mulai/selesai, kegiatan, hasil). Rekap jurnal, hari aktif, dan
  total jam dihitung otomatis.
- **Laporan mengikuti template sekolah** (`TEMPLATE LAPORAN PKL 2024-2025.docx`, lihat
  `docs/template-pkl-struktur.md`): sampul, lembar pengesahan sekolah & DU/DI, kata pengantar,
  daftar isi, identitas siswa & instansi, BAB I–IV, agenda harian, laporan berkala, daftar hadir,
  dan jam kerja — 14 halaman A4, terisi otomatis dari data aplikasi.
- **Fleksibel**: menu **Template** mengatur bagian mana yang dicetak (bisa dimatikan), nama kepala
  sekolah + NIP, NIP pembimbing, pimpinan DU/DI, tahun pelajaran, **logo sekolah (foto)**, font
  (Times New Roman/Arial/Calibri/Cambria), ukuran (10–12 pt), spasi (1,15/1,5/2), dan
  **jam kerja mingguan**. Menu **Isi Laporan → Tulis** menyunting semua teks bab (kata pengantar,
  latar belakang, sekilas instansi, penutup, lampiran). Semua tersimpan offline dan bisa
  dikembalikan ke teks bawaan.
- **Ekspor PDF**: tombol **Simpan PDF** memanggil `window.Android.exportPdf(html, nama)`
  (`AndroidBridge` → `PrintManager` dengan kertas A4). Di dialog cetak Android pilih
  **Simpan sebagai PDF**; berkas tersimpan di folder Unduhan dengan nama
  `Laporan-PKL-<nama>-<tanggal>.pdf`. Tanpa internet dan tanpa aplikasi tambahan.
  Pratinjau laporan bisa dibuka lebih dulu (**Pratinjau Laporan**), termasuk tombol **Cetak**.
- **Foto profil**: ketuk avatar di kartu profil (ikon kamera) atau **Ganti Foto**. Gambar dikecilkan
  ke 320×320 JPEG (±30 KB) lalu disimpan di `store.profile.photo` sehingga tetap ada setelah app ditutup.
  **Hapus Foto** mengembalikan avatar inisial.
- **Catatan** (tab **Catatan**): judul, isi, tag (umum/PKL/usaha/pribadi), dan sematkan (pin).
  Ada pencarian langsung; catatan yang disematkan tampil paling atas.
- Semua data baru ikut di key `localStorage['syarif_workspace_v2']`, jadi tetap ada setelah app
  ditutup dan ikut tersimpan pada cadangan JSON.

## Suara pengingat sholat = azan

- Jadwal sholat dikirim ke native dengan `soundType: 'adzan'`; `AlarmService` memutar
  `android.resource://com.syarif.workspace/res/raw/adzan.mp3` sekali sampai selesai
  (maksimal 5 menit) pada channel **Alarm Adzan**, dengan getaran dan notifikasi layar penuh.
- Pengingat persiapan sebelum sholat (`prayerPreMinutes`) memakai nada alarm biasa (`res/raw/alarm.mp3`),
  sehingga azan hanya berbunyi tepat waktu sholat.
- Di WebView/browser (tombol **Tes Adzan**), `adzan.mp3` yang sama diputar lewat Web Audio
  (`fetch('res/raw/adzan.mp3')` → berkas lokal, bukan jaringan); melodi offline hanya dipakai
  sebagai cadangan bila berkas gagal dimuat.

## Data & penyimpanan

- Semua data (keuangan, tabungan, agenda, pengaturan) tetap di `localStorage` key
  `syarif_workspace_v2` di dalam WebView app — sama seperti HTML asli, dan tidak dihapus saat app ditutup.
- Tidak ada API key atau kredensial apa pun di dalam app. Kunci lama di
  `localStorage['amanahku_gemini_key_v1']` otomatis dihapus saat app dibuka.
- Tidak ada permintaan jaringan sama sekali (0 URL jaringan; satu-satunya `fetch()` membaca berkas
  suara lokal `res/raw/adzan.mp3`), jadi seluruh fitur berjalan dengan internet mati / mode pesawat.
- Data baru: `store.pkl` (identitas + jurnal), `store.notes` (catatan), `store.profile.photo` (foto profil).

## Izin wajib setelah instal

Lihat **[PERMISSIONS.md](PERMISSIONS.md)**. Singkatnya: buka **Pengaturan (ikon gerigi)**, ketuk
**Aktifkan** berulang sampai notifikasi, "Alarm & pengingat", dan "Baterai: Tidak dibatasi" aktif;
di HP Xiaomi/Oppo/Vivo/Samsung tambahkan **Autostart** dan kunci app di Recent Apps.

## Memasang / memperbarui APK ("Aplikasi tidak terpasang")

Build runner membuat `debug.keystore` baru setiap kali, sehingga APK lama dan baru punya
sertifikat berbeda dan Android menolak pembaruan. Sejak versi 1.2 semua APK ditandatangani
dengan **kunci tetap** `keystore/release.p12` (`signingConfigs.syarif` di
`android/app/build.gradle`, dipatch otomatis oleh `scripts/apply-native.py`),
dan CI memverifikasi sidik jarinya (`keystore/FINGERPRINT.txt`) — build dengan tanda tangan
berbeda akan gagal.

Kalau HP masih berisi APK versi lama (1.0/1.1, kunci berbeda):

1. Buka app lama → **Profil → Simpan File** (cadangan `.json` masuk folder **Unduhan**).
2. Hapus app lama (uninstall).
3. Pasang APK baru dari `apk/SyarifWorkspace-debug.apk`.
4. Buka app → **Profil → Muat File** → pilih cadangan tadi.

Cadangan berisi seluruh data (keuangan, tabungan, agenda, PKL, catatan, foto profil, pengaturan).
Tombol **Unduh JSON** / **Pulihkan** tetap ada untuk memakai berkas cadangan di luar app.

Pesan galat lain: *file tidak bisa diklik* → buka lewat Files/My Files; *Play Protect* →
"Instal tetap"; *"Diblokir karena membahayakan"* → izinkan "Instal aplikasi tak dikenal"
untuk aplikasi Files yang dipakai memasang.

## Pengujian

Lihat **[TESTING.md](TESTING.md)** — berisi perintah tes otomatis yang sudah dijalankan beserta
hasilnya, dan daftar pengujian yang **harus** dilakukan di HP (tidak bisa dijalankan di lingkungan build).
