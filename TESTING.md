# Pengujian — apa yang sudah dijalankan, apa yang belum

## Ringkasan jujur

| # | Pengujian yang diminta | Status di sini | Bukti / cara verifikasi |
|---|---|---|---|
| 1 | Alarm kegiatan 1 menit ke depan, app ditutup, layar terkunci → notifikasi + suara | **Logika terverifikasi otomatis; perilaku fisik belum** | Unit test `alarmBerbunyi_…` (service dipanggil AlarmReceiver, `MediaPlayer` benar-benar `start()`, notifikasi `CATEGORY_ALARM` + full-screen + 2 aksi). Bunyi di speaker & tampil di layar kunci **harus dicek di HP** (lihat langkah A). |
| 2 | Tombol **Tunda 5 menit** dan **Matikan** berfungsi | **Terverifikasi otomatis** | `aksiTunda5Menit_…` (alarm baru ±5 menit), `aksiMatikan_…` (suara berhenti, notifikasi hilang), `aksiTunda_tidakHilangSaatHtmlSinkronisasiLagi`. |
| 3 | Alarm tetap jalan setelah reboot | **Logika terverifikasi otomatis; reboot nyata belum** | `bootReceiver_memasangUlangSetelahReboot`, `bootReceiver_menanganiTimeSetDanTimezoneChanged`, `appDibuka_memasangUlangJadwalTersimpan`. Jadwal disimpan di *device-protected storage* agar terbaca saat `LOCKED_BOOT_COMPLETED`. Reboot HP nyata **harus dicek** (langkah C). |
| 4 | Alarm adzan berbunyi tepat waktu | **Logika terverifikasi otomatis; waktu nyata belum** | `alarmAdzan_memakaiChannelAdzanDanSuaraAdzan` (channel adzan, `res/raw/adzan.mp3`, tanpa tombol tunda), `syncAlarms_memasangExactAlarmAllowWhileIdle` (memakai `setExactAndAllowWhileIdle`). Ketepatan waktu di HP **harus dicek** (langkah D). |
| 5 | Alarm jalan saat internet mati | **Terverifikasi otomatis** | Uji web `Fitur inti tetap 100% offline` (satu-satunya URL jaringan = kode ruang chat `ntfy.sh`; 0 GPS; 0 API daring), `HTML tidak memuat Tailwind CDN / Google Fonts`, `Jadwal sholat tetap tampil dari data lokal`, `Tanpa internet halaman tetap berjalan`. Alarm native memakai `AlarmManager` (tanpa jaringan). Uji mode pesawat di HP: langkah E. |
| 6 | Data keuangan, tabungan, agenda, pengaturan tetap ada setelah app ditutup & dibuka | **Terverifikasi otomatis (simulasi reload)** | Uji web `Persistence: …` (2 pemeriksaan): data ditulis ke `localStorage['syarif_workspace_v2']` dan setelah halaman dibuat ulang dengan storage yang sama semua data kembali. Uji dengan app benar-benar ditutup di HP: langkah F. |
| 7 | Laporan PKL sesuai template sekolah (dapat disesuaikan) + ekspor PDF satu tombol | **Logika & dokumen terverifikasi otomatis; dialog cetak Android belum** | Uji web `Laporan PKL: …` (jurnal tersimpan, rekap jam/hari benar 14,5 jam, dokumen laporan memuat identitas+jurnal+kesimpulan, `window.Android.exportPdf` dipanggil dengan nama `Laporan-PKL-<nama>-<tanggal>`), uji native `bridge_mengeksporLaporanPdfLewatPrintManager` (nama berkas dibersihkan, `PrintManager` tersedia). Menyimpan PDF di HP: langkah G. |
| 8 | Foto profil & catatan | **Terverifikasi otomatis** | Uji web `Foto profil: …` (foto tampil di top bar & kartu profil, hapus mengembalikan inisial, foto tersimpan di store) dan `Catatan: …` (tambah, cari, sematkan, ubah, hapus). |
| 11 | Nama aplikasi **AmanahKu** & ikon modern | **Terverifikasi otomatis (aset & string)** | Uji web `Nama aplikasi AmanahKu & ikon launcher modern tersedia`: 20 PNG (5 density × legacy/round/foreground/monochrome) berukuran tepat, adaptive icon v26 + monochrome v33, latar gradasi, `app_name`/`title_activity_main`/`appName` = AmanahKu, serta SVG sumber tersimpan di `native/res/`. Tampilan ikon di layar utama: cek di HP (langkah I). |
| 10 | APK bisa dipasang / diperbarui (bukan "Aplikasi tidak terpasang") | **Terverifikasi otomatis (manifest & sertifikat); pemasangan di HP belum** | Sebelum v1.2: tiap build ditandatangani `debug.keystore` baru (sertifikat `95:A1:17…` vs `AD:CA:D2…` pada APK sebelumnya) sehingga update ditolak Android. Sekarang `signingConfigs.syarif` memakai `keystore/release.p12` untuk **debug & release**, CI memeriksa `apksigner verify --print-certs` = `keystore/FINGERPRINT.txt` dan menolak build `testOnly`. Pemasangan sesungguhnya: langkah H. |
| 17 | Aplikasi baru dipasang benar-benar kosong | **Terverifikasi otomatis** | Uji web `Pemasangan baru benar-benar kosong (tanpa contoh transaksi/kegiatan/tabungan/produk)`: dokumen dibuka dengan localStorage kosong (kondisi setelah APK dipasang) → transaksi, kegiatan, tabungan, catatan, jurnal PKL, produk, dan kiriman kode semuanya 0, saldo `Rp 0`, belum login, nama profil kosong ("Belum diisi"). |
| 12 | 3 user: **Devan**, **Syandi** (petugas) & **Syarif** (Operator) | **Terverifikasi otomatis** | Uji web `3 user tersedia: Devan, Syandi (petugas) & Syarif (operator)` (daftar user tampil, login/logout, `akIsOperator()` hanya Syarif). |
| 13 | Scan produk → kirim kode → Terima Operator | **Terverifikasi otomatis (logika UI & decoder barcode)** | Uji web `Scan produk: …` (barcode dikenal & produk baru tersimpan, kode tiket `AB1234`, qty/harga tersimpan, sheet hasil tampil) dan `Terima Operator: …` (petugas tidak bisa menerima, Operator menerima/menolak, input kode manual, status "Diterima" terlihat oleh pengirim). **Pemindai barcode 1D offline**: uji web `Pemindai barcode 1D offline: EAN-13 dari foto produk terbaca (8994324300583)` (barcode pada foto produk pengguna: EAN-13 + EAN-8 terbaca, tahan noise, gambar acak tidak menghasilkan kode palsu) dan `Scan produk menerima hasil pemindai barcode 1D`. Scan kamera fisik: langkah **J**. |
| 14 | Chat antar 3 user | **Terverifikasi otomatis (transport palsu)** | Uji web `Chat antar user: …` (pesan terkirim lewat kode ruang, pesan masuk dari user lain muncul di layar & inbox, kode ruang bisa diganti). Uji HP nyata (2 HP/satu HP ganti akun): langkah **K**. |
| 15 | Kirim kode tetap jalan tanpa internet | **Terverifikasi otomatis** | Uji web `Kirim kode tetap bisa tanpa internet (kode tiket manual)` (kiriman masuk antrean, kode tiket tetap tampil, Operator bisa menerima lewat input manual). |
| 16 | Alarm: notifikasi hilang & suara bunyi terus | **Terverifikasi otomatis (native + web)** | Unit test native `notifikasiAlarm_tidakBisaDihilangkanDanTombolMatikanSelaluAda` (ongoing, tidak auto-cancel, tombol Matikan ada, channel v2 HIGH), `tombolMatikanDariApp_…` (suara berhenti, notifikasi hilang), `panelMatikanAlarm_tampilDanTombolnyaBekerja`; uji web `Alarm: tombol Matikan …`, `Alarm: nada di JS tidak bisa menyala tanpa alarm aktif`, `Diagnosa izin notifikasi …`. Perilaku di HP: langkah **L**. |
| 9 | Suara pengingat sholat memakai azan | **Terverifikasi otomatis (logika); bunyi di HP belum** | Uji web `Suara pengingat sholat memakai adzan (adzan.mp3 tertanam)` (5 alarm Subuh..Isya `soundType: 'adzan'`, pengingat persiapan tetap nada biasa, `res/raw/adzan.mp3` ikut dipaket di `www/`), uji native `alarmAdzan_memakaiChannelAdzanDanSuaraAdzan`. Bunyi azan dari speaker: langkah D. |

**Kenapa tidak bisa diuji di perangkat dari sini:** lingkungan kerja ini tidak punya Android SDK,
emulator, maupun `/dev/kvm` (virtualisasi), dan tidak ada HP yang terhubung. Kompilasi Gradle
dijalankan di runner GitHub Actions (Ubuntu + JDK 17 + Android SDK 34). Karena itu semua pengujian
di atas adalah **eksekusi nyata** dari kode: 24 unit test native di JVM (Robolectric menyimulasikan
`AlarmManager`, `NotificationManager`, `BroadcastReceiver`, `MediaPlayer`, `PrintManager`) dan 40 pemeriksaan
integrasi HTML di Node/jsdom (termasuk decoder barcode 1D yang diuji dengan barcode
`8994324300583` dari foto produk pengguna). Yang **tidak** bisa dibuktikan otomatis: suara keluar dari speaker,
notifikasi tampil di layar kunci HP tertentu, dan reboot perangkat fisik.

## Hasil eksekusi terakhir

Workflow `Build APK` (GitHub Actions) run `47094319604`, commit `0bf4efd` branch `arena/f547f01e-apk-harian`
(APK final di `apk/AmanahKu-release.apk`, 7,1 MB, SHA-256 `8964edbe240f19014190b8f122dd0ddce7dddfad93d19eaafc0b8dd9847d8829`):

```
node scripts/prepare-web.js     → www/ siap: 335 KB HTML (index.html + modul toko), 27 KB CSS
                                  + fonts + barcode1d.js (19 KB decoder EAN/Code-128/39 offline) + jsQR.js (256 KB, QR) + res/raw/adzan.mp3 & alarm.mp3
node scripts/test-web.js        → Total 40 pemeriksaan web, 0 gagal
:app:testDebugUnitTest          → com.syarif.workspace.AlarmFlowTest: tests=23 failures=0 errors=0
                                  com.getcapacitor.myapp.ExampleUnitTest: tests=1 failures=0
./gradlew assembleRelease       → app-release.apk (7,1 MB, tidak debuggable) + SHA-256
Isi APK diverifikasi: package com.syarif.workspace, targetSdk 34,
  izin: POST_NOTIFICATIONS / SCHEDULE_EXACT_ALARM / USE_EXACT_ALARM / RECEIVE_BOOT_COMPLETED /
  FOREGROUND_SERVICE / FOREGROUND_SERVICE_MEDIA_PLAYBACK / WAKE_LOCK / VIBRATE /
  USE_FULL_SCREEN_INTENT / REQUEST_IGNORE_BATTERY_OPTIMIZATIONS / CAMERA (scan produk) / INTERNET
  (izin lokasi GPS sudah dihapus),
  assets/public/index.html di dalam APK memuat akOpenScan / akKirimKode / akTerimaKode / akBukaTerimaKode /
  AK_USERS (Devan, Syandi, Syarif) / akOpenCamera & akRenderAlarmHealth, 1 URL jaringan (kode ruang ntfy.sh),
  assets/public/jsQR.js ada, service AlarmService (mediaPlayback), receiver AlarmReceiver + BootReceiver,
  res/raw/adzan.mp3 + res/raw/alarm.mp3, kelas AlarmOverlay (panel Matikan) di dalam classes4.dex.
```

Daftar 23 unit test native (`native/test/.../AlarmFlowTest.java`) — semua LULUS:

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
[LULUS] bridge_mengeksporLaporanPdfLewatPrintManager
[LULUS] bridge_salinTeks
[LULUS] bridge_statusMenyertakanJumlahJadwal
[LULUS] bridge_menyimpanCadanganKeUnduhanDanNamaBerkasAman
[LULUS] bridge_memilihBerkasCadanganTanpaCrash
[LULUS] notifikasiAlarm_tidakBisaDihilangkanDanTombolMatikanSelaluAda
[LULUS] tombolMatikanDariApp_menghentikanSuaraDanMenandaiTidakBerbunyi
[LULUS] statusMenyertakanKesehatanNotifikasi
[LULUS] panelMatikanAlarm_tampilDanTombolnyaBekerja
```

Daftar 40 pemeriksaan web (`scripts/test-web.js`): aset offline (3), halaman tanpa error JS,
data awal, navigasi 9 tab, **laporan PKL + ekspor PDF**, **catatan**, **foto profil**,
**suara pengingat sholat memakai adzan**, **cadangan data**, **template laporan PKL fleksibel**,
**nama & ikon launcher AmanahKu**, alarm nyata dilewati saat native aktif, key `test-` tetap jalan,
kontrak `syncAlarms`, sinkronisasi mengganti seluruh jadwal, persistence (2), **AI Gemini & API key terhapus**,
status izin di menu Pengaturan, `requestNotificationPermission`, `sendSystemNotification`,
**fitur inti 100% offline**, jadwal sholat dari data lokal, offline,
**3 user (Devan/Syandi/Syarif)**, **pemindai barcode 1D (EAN-13/UPC/EAN-8) dari foto**, **scan produk & simpan produk**, **kirim kode + Terima Operator +
kode manual**, **chat lewat kode ruang**, **kirim kode tanpa internet**, **Matikan alarm membersihkan
nada/getar/banner/tunda**, **penjaga nada alarm & stop native**, **diagnosa izin notifikasi**.

## Langkah uji manual di HP (wajib dilengkapi pemilik app)

Persiapan: pasang `apk/AmanahKu-release.apk`, lalu **Pengaturan → Aktifkan** sampai baris status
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
Isi 1 transaksi, 1 tabungan, 1 agenda, 1 jurnal PKL, 1 catatan, ganti foto profil → `adb shell am force-stop com.syarif.workspace`
→ buka lagi: semua data dan pengaturan masih ada.

**G. Laporan PKL → PDF**
1. Tab **PKL** → **Identitas** (isi nama, sekolah, instansi, periode, pembimbing) → Simpan.
   Lengkapi juga **Template** (kepala sekolah, NIP, logo sekolah, jam kerja) dan
   **Isi Laporan → Tulis** (kata pengantar, sekilas instansi, penutup).
   Cocokkan dengan file `TEMPLATE LAPORAN PKL 2024-2025.docx`.
2. **+ Jurnal** beberapa kali (tanggal, jam mulai/selesai, kegiatan, hasil).
3. Cek rekap (jumlah jurnal, hari aktif, total jam) lalu **Pratinjau Laporan**.
4. Ketuk **Simpan PDF** → dialog cetak Android muncul → pilih **Simpan sebagai PDF** →
   berkas `Laporan-PKL-<nama>-<tanggal>.pdf` tersimpan di **Unduhan** (buka lewat Files/Drive).
5. Buka PDF: kop laporan, tabel jurnal, kolom tanda tangan, dan kesimpulan harus lengkap
   dan tidak terpotong di kertas A4.

**H. Pasang / perbarui APK**
1. Kalau HP masih berisi APK lama (1.0/1.1): buka app lama → **Profil → Simpan File** (cadangan masuk **Unduhan**).
2. Uninstall app lama, pasang `apk/AmanahKu-release.apk` → harus muncul "Aplikasi terpasang".
3. Buka app → **Profil → Muat File** → pilih `cadangan-syarif-<tanggal>.json` → semua data kembali.
4. Uji pembaruan: pasang APK build berikutnya **tanpa uninstall** → harus terpasang sebagai pembaruan
   (tanda tangan sama). Cek dengan `adb shell dumpsys package com.syarif.workspace | grep versionName`
   (harus `1.5`).

**I. Nama & ikon**
1. Pasang APK → di layar utama harus muncul **AmanahKu** dengan ikon perisai emas + centang
   di latar teal (bukan ikon default Capacitor).
2. Di Recent Apps dan judul jendela juga tertulis AmanahKu.
3. Android 13+: tekan lama ikon → *Tema ikon* harus tetap rapi (monochrome).
4. Beberapa peluncur menyimpan ikon lama di cache: pasang ulang atau restart HP bila ikon belum berubah.

**J. Scan produk (kamera) → kirim kode**
1. Buka tab **Toko** → masuk sebagai **Devan** → **Scan Produk** → **Buka Kamera** (izinkan kamera).
   Arahkan ke barcode batang produk (contoh pada kotak susu: `8994324300583`). Pemindai otomatis
   memakai decoder EAN/Code-128/Code-39 bawaan app, jadi tetap jalan walau HP tidak punya
   `BarcodeDetector`. Bila kamera susah fokus: **Scan dari Foto** → pilih foto barcode dari galeri.
2. Cek kode terisi otomatis; produk yang dikenal muncul namanya. Produk baru: isi nama & harga.
3. Tekan **Lanjut Kirim Kode** → isi jumlah → **Kirim Kode** → muncul **kode tiket** (mis. `AB1234`).

**K. Terima Operator & chat**
1. Di HP yang sama: tab **Toko** → **Keluar** → masuk sebagai **Syarif** → panel **Terima Kode dari
   Petugas** → kode kiriman Devan muncul → **Terima** (atau salin kode tiket lalu tempel di
   **Titip kode manual**).
2. Buka tab **Chat** → pilih **Devan** → kirim pesan → masuk sebagai Devan → tab **Chat** →
   pesan Syarif harus muncul (dengan internet). Bila HP tanpa internet, pesan tertulis
   "menunggu sinyal" dan terkirim otomatis setelah online.
3. Samakan **Kode Ruang** di Pengaturan pada semua HP agar kode & chat nyambung.

**L. Alarm: notifikasi muncul & bisa dimatikan (perbaikan 1.5)**
1. Pengaturan → panel status harus hijau. Bila ada **Perhatian** (mis. "Channel notifikasi MATI"),
   tekan **Perbaiki** dan aktifkan semua.
2. Buat alarm 1 menit → tutup app → kunci layar. Saat berbunyi: **notifikasi alarm harus muncul**
   di bar atas/layar kunci dan **tidak bisa digeser hilang**. Bila diketuk, aplikasi terbuka dengan
   panel hitam **Matikan / Tunda 5 menit** di atas.
3. Tekan **Matikan** (di notifikasi atau di panel) → suara **dan getaran harus langsung berhenti**,
   notifikasi hilang. Tekan **Tunda 5 menit** → suara berhenti, alarm kembali ±5 menit lagi.
4. Kalau suara masih bunyi walau semua sudah ditekan: Pengaturan → **Matikan Semua Alarm & Suara yang
   Berbunyi** (memanggil `window.Android.stopAlarm()`).

## Yang belum / tidak bisa diverifikasi di sesi ini

- Suara benar-benar terdengar dari speaker dan pada volume alarm (butuh perangkat).
- Notifikasi tampil di layar kunci HP merek tertentu (MIUI/ColorOS/One UI punya kebijakan tambahan).
- Reboot perangkat fisik dan `LOCKED_BOOT_COMPLETED` sungguhan.
- Ketepatan waktu adzan terhadap jadwal sholat nyata (bergantung jam HP & jadwal kota yang dipilih;
  jadwal kota memakai tabel statis, sedangkan lokasi kustom memakai perhitungan astronomi lokal).
- APK release/Play Store: yang disediakan adalah **debug APK** (dapat dipasang langsung, bukan untuk Play).
- Dialog cetak Android & hasil PDF yang benar-benar tersimpan di folder Unduhan (butuh perangkat;
  di sandbox tidak ada `PrintManager`/layanan cetak).
- Kualitas foto profil setelah dikompres di HP nyata, dan bunyi azan penuh dari speaker.
- Pemasangan/pembaruan APK di HP nyata (diverifikasi di CI hanya sampai sertifikat & manifest APK).
