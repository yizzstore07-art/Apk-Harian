package com.syarif.workspace;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.service.notification.StatusBarNotification;

import androidx.test.core.app.ApplicationProvider;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlarmManager;
import org.robolectric.shadows.ShadowApplication;
import org.robolectric.shadows.ShadowMediaPlayer;
import org.robolectric.shadows.ShadowMediaPlayer.MediaInfo;
import org.robolectric.shadows.util.DataSource;

import java.util.List;

/**
 * Uji otomatis lapisan native alarm. Dijalankan di JVM (Robolectric mensimulasikan
 * AlarmManager, NotificationManager, BroadcastReceiver, dan MediaPlayer).
 *
 * <p>Ini membuktikan logika penjadwalan/notifikasi/suara. Pembuktian fisik
 * (notifikasi benar-benar muncul di layar kunci, speaker berbunyi, reboot HP nyata)
 * tetap harus dilakukan di perangkat — lihat TESTING.md.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {33})
public class AlarmFlowTest {

    private Context context;
    private ShadowAlarmManager shadowAlarm;

    @Before
    public void setUp() {
        context = ApplicationProvider.getApplicationContext();
        // Android 12+ butuh izin "Alarm & pengingat"; di perangkat nyata pengguna memberikannya
        // lewat tombol izin di app. Di sini disimulasikan sudah diberikan.
        Shadows.shadowOf((AlarmManager) context.getSystemService(Context.ALARM_SERVICE))
                .setCanScheduleExactAlarms(true);
        shadowAlarm = Shadows.shadowOf((AlarmManager) context.getSystemService(Context.ALARM_SERVICE));
        shadowAlarm.getScheduledAlarms().clear();
        AlarmScheduler.cancelAll(context);
        shadowAlarm.getScheduledAlarms().clear();
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.cancelAll();
        ShadowMediaPlayer.resetStaticState();
        AlarmService.playCount = 0;
        AlarmService.lastPlayedSound = "";
    }

    // ------------------------------------------------------------------ helper

    private String json(long... entries) {
        return jsonFor(entries);
    }

    /** Membuat JSON jadwal: pasangan (id, timestamp) dengan soundType "standard"/"adzan" bergantian. */
    private String jsonFor(long[] entries) {
        JSONArray arr = new JSONArray();
        try {
            for (int i = 0; i + 1 < entries.length; i += 2) {
                arr.put(new JSONObject()
                        .put("id", (int) entries[i])
                        .put("title", "Jadwal " + entries[i])
                        .put("body", "body " + entries[i])
                        .put("timestamp", entries[i + 1])
                        .put("soundType", i % 4 == 0 ? "standard" : "adzan"));
            }
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
        return arr.toString();
    }

    /** Jumlah alarm di AlarmManager yang waktunya masih > 1 menit dari sekarang. */
    private int futureAlarmCount() {
        long threshold = System.currentTimeMillis() + 60_000L;
        int n = 0;
        for (ShadowAlarmManager.ScheduledAlarm a : shadowAlarm.getScheduledAlarms()) {
            if (a.triggerAtTime > threshold) n++;
        }
        return n;
    }

    /** Menempatkan satu alarm PendingIntent milik jadwal tersimpan ke shadow AlarmManager. */
    private void seedAlarmFromStore(long triggerAt, String title, String sound) {
        int id = 4242;
        Intent i = new Intent(context, AlarmReceiver.class)
                .putExtra(AlarmScheduler.EXTRA_ID, id)
                .putExtra(AlarmScheduler.EXTRA_TITLE, title)
                .putExtra(AlarmScheduler.EXTRA_BODY, "uji")
                .putExtra(AlarmScheduler.EXTRA_SOUND, sound);
        PendingIntent pi = PendingIntent.getBroadcast(context, id, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        ((AlarmManager) context.getSystemService(Context.ALARM_SERVICE))
                .setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
    }

    private ShadowApplication shadowApp() {
        return Shadows.shadowOf((android.app.Application) context);
    }

    // ------------------------------------------------------------------ 1. exact alarm

    @Test
    public void syncAlarms_memasangExactAlarmAllowWhileIdle() {
        long future = System.currentTimeMillis() + 60_000L;
        int n = AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{5001, future})));

        assertEquals(1, n);
        assertEquals("setExactAndAllowWhileIdle", AlarmScheduler.lastScheduleApi);
        List<ShadowAlarmManager.ScheduledAlarm> alarms = shadowAlarm.getScheduledAlarms();
        assertEquals(1, alarms.size());
        assertEquals(AlarmManager.RTC_WAKEUP, alarms.get(0).getType());
        assertEquals(future, alarms.get(0).triggerAtTime);
    }

    @Test
    public void syncAlarms_melewatiJadwalYangSudahLewat() {
        long past = System.currentTimeMillis() - 5_000L;
        long future = System.currentTimeMillis() + 60_000L;
        int n = AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{1, past, 2, future})));
        assertEquals(1, n);
        assertEquals(1, shadowAlarm.getScheduledAlarms().size());
    }

    // ------------------------------------------------------------------ 2. sinkronisasi membatalkan jadwal lama

    @Test
    public void syncAlarms_membatalkanSeluruhJadwalLama() {
        long now = System.currentTimeMillis();
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{1, now + 60_000L, 2, now + 120_000L})));
        assertEquals(2, shadowAlarm.getScheduledAlarms().size());

        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{3, now + 180_000L})));
        List<ShadowAlarmManager.ScheduledAlarm> alarms = shadowAlarm.getScheduledAlarms();
        // Alarm lama benar-benar dibatalkan (tidak menumpuk => tidak ada alarm ganda).
        assertEquals(1, alarms.size());
        assertEquals(now + 180_000L, alarms.get(0).triggerAtTime);
        assertEquals(1, AlarmScheduler.scheduledCount(context));
    }

    @Test
    public void syncAlarms_jsonRusakTidakMerusakJadwal() {
        long now = System.currentTimeMillis();
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{1, now + 60_000L})));
        AndroidBridge bridge = new AndroidBridge(Robolectric.buildActivity(MainActivity.class).get());
        assertEquals(-1, bridge.syncAlarms("{ bukan json"));
        assertEquals(1, AlarmScheduler.scheduledCount(context));
    }

    // ------------------------------------------------------------------ 3. reboot / ganti jam / zona waktu

    @Test
    public void bootReceiver_memasangUlangSetelahReboot() {
        long now = System.currentTimeMillis();
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{7, now + 300_000L, 8, now + 600_000L})));
        // Simulasi reboot: AlarmManager kehilangan seluruh alarm (seperti setelah HP mati).
        shadowAlarm.getScheduledAlarms().clear();

        boot("android.intent.action.BOOT_COMPLETED");

        assertEquals(2, shadowAlarm.getScheduledAlarms().size());
        assertEquals("setExactAndAllowWhileIdle", AlarmScheduler.lastScheduleApi);
    }

    @Test
    public void bootReceiver_menanganiTimeSetDanTimezoneChanged() {
        long now = System.currentTimeMillis();
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{9, now + 120_000L})));

        shadowAlarm.getScheduledAlarms().clear();
        boot("android.intent.action.TIME_SET");
        assertEquals(1, shadowAlarm.getScheduledAlarms().size());

        shadowAlarm.getScheduledAlarms().clear();
        boot("android.intent.action.TIMEZONE_CHANGED");
        assertEquals(1, shadowAlarm.getScheduledAlarms().size());
    }

    private void boot(String action) {
        Intent intent = new Intent(action);
        BootReceiver receiver = new BootReceiver();
        receiver.onReceive(context, intent);
        // BootReceiver memakai goAsync() + thread; tunggu sebentar agar selesai.
        long deadline = System.currentTimeMillis() + 3000;
        while (System.currentTimeMillis() < deadline) {
            try {
                Thread.sleep(50);
            } catch (InterruptedException ignored) {
            }
            if (!shadowAlarm.getScheduledAlarms().isEmpty()) break;
        }
    }

    // ------------------------------------------------------------------ 4. alarm berbunyi: service + notifikasi

    @Test
    public void alarmBerbunyi_memutarSuaraDanMenampilkanNotifikasiDenganAksi() {
        prepareMediaPlayer();
        long at = System.currentTimeMillis() + 60_000L;
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{5001, at})));
        PendingIntent pi = shadowAlarm.getNextScheduledAlarm().operation;

        // AlarmManager "membunyikan" alarm -> PendingIntent -> AlarmReceiver
        Intent fired = new Intent(context, AlarmReceiver.class);
        fired.putExtra(AlarmScheduler.EXTRA_ID, 5001);
        fired.putExtra(AlarmScheduler.EXTRA_TITLE, "Cek stok gudang");
        fired.putExtra(AlarmScheduler.EXTRA_BODY, "Sekarang pukul 10:00");
        fired.putExtra(AlarmScheduler.EXTRA_SOUND, "standard");
        new AlarmReceiver().onReceive(context, fired);

        Intent serviceIntent = shadowApp().getNextStartedService();
        assertNotNull("AlarmService harus dinyalakan oleh AlarmReceiver", serviceIntent);
        assertEquals(AlarmService.class.getName(), serviceIntent.getComponent().getClassName());

        AlarmService service = Robolectric.buildService(AlarmService.class, serviceIntent)
                .create().startCommand(0, 0).get();

        // Suara benar-benar diputar lewat MediaPlayer dengan stream alarm.
        assertEquals(1, AlarmService.playCount);
        assertEquals("standard", AlarmService.lastPlayedSound);
        assertNotNull(pi);

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        StatusBarNotification[] posted = nm.getActiveNotifications();
        assertTrue("notifikasi alarm harus tampil", posted.length >= 1);
        Notification n = null;
        for (StatusBarNotification sbn : posted) {
            if (sbn.getId() == 5001) n = sbn.getNotification();
        }
        assertNotNull(n);
        assertNotNull("notifikasi alarm harus punya aksi", n.actions);
        assertEquals(2, n.actions.length);
        assertEquals("Tunda 5 menit", n.actions[0].title.toString());
        assertEquals("Matikan", n.actions[1].title.toString());
        assertEquals(AlarmService.CHANNEL_ACTIVITY_V2, n.getChannelId());
        assertNotNull("klik notifikasi membuka MainActivity", n.contentIntent);

        Robolectric.buildService(AlarmService.class).destroy();
    }

    @Test
    public void alarmAdzan_memakaiChannelAdzanDanSuaraAdzan() {
        prepareMediaPlayer();
        long at = System.currentTimeMillis() + 30_000L;
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{1, at, 6001, at})));

        Intent fired = new Intent(context, AlarmReceiver.class)
                .putExtra(AlarmScheduler.EXTRA_ID, 6001)
                .putExtra(AlarmScheduler.EXTRA_TITLE, "Adzan Dzuhur")
                .putExtra(AlarmScheduler.EXTRA_BODY, "Cirebon · Pukul 12:00")
                .putExtra(AlarmScheduler.EXTRA_SOUND, "adzan");
        new AlarmReceiver().onReceive(context, fired);

        Intent svc = shadowApp().getNextStartedService();
        AlarmService service = Robolectric.buildService(AlarmService.class, svc).create().startCommand(0, 0).get();

        assertEquals("adzan", AlarmService.lastPlayedSound);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        Notification n = null;
        for (StatusBarNotification sbn : nm.getActiveNotifications()) {
            if (sbn.getId() == 6001) n = sbn.getNotification();
        }
        assertNotNull(n);
        assertEquals(AlarmService.CHANNEL_ADZAN_V2, n.getChannelId());
        // Adzan tidak punya tombol tunda, hanya "Matikan"/"Hentikan".
        assertEquals(1, n.actions.length);
        Robolectric.buildService(AlarmService.class).destroy();
    }

    // ------------------------------------------------------------------ 5. Tunda & Matikan

    @Test
    public void aksiTunda5Menit_memasangAlarmBaruLimaMenitKemudian() {
        prepareMediaPlayer();
        long before = System.currentTimeMillis();
        seedAlarmFromStore(before + 30_000L, "Rekap kas", "standard");
        assertEquals(1, shadowAlarm.getScheduledAlarms().size());

        Intent ring = new Intent(context, AlarmReceiver.class)
                .putExtra(AlarmScheduler.EXTRA_ID, 7001)
                .putExtra(AlarmScheduler.EXTRA_TITLE, "Rekap kas")
                .putExtra(AlarmScheduler.EXTRA_BODY, "10 menit lagi")
                .putExtra(AlarmScheduler.EXTRA_SOUND, "standard");
        new AlarmReceiver().onReceive(context, ring);
        Intent svc = shadowApp().getNextStartedService();
        AlarmService service = Robolectric.buildService(AlarmService.class, svc).create().startCommand(0, 0).get();

        Intent snooze = new Intent(context, AlarmService.class)
                .setAction(AlarmService.ACTION_SNOOZE)
                .putExtra(AlarmScheduler.EXTRA_ID, 7001)
                .putExtra(AlarmScheduler.EXTRA_TITLE, "Rekap kas")
                .putExtra(AlarmScheduler.EXTRA_BODY, "10 menit lagi")
                .putExtra(AlarmScheduler.EXTRA_SOUND, "standard");
        service.onStartCommand(snooze, 0, 0);

        // Alarm asli yang tadi berbunyi dianggap sudah dicabut sistem (di perangkat nyata alarm
        // sekali-pakai otomatis hilang setelah berbunyi).
        List<ShadowAlarmManager.ScheduledAlarm> remaining = shadowAlarm.getScheduledAlarms();
        long snoozeAt = 0;
        int snoozeCount = 0;
        for (ShadowAlarmManager.ScheduledAlarm a : remaining) {
            if (a.triggerAtTime - System.currentTimeMillis() > 4 * 60_000L) {
                snoozeAt = a.triggerAtTime;
                snoozeCount++;
            }
        }
        assertEquals("tepat satu alarm tunda dipasang", 1, snoozeCount);
        long delta = snoozeAt - System.currentTimeMillis();
        assertTrue("tunda harus ~5 menit, aktual " + delta, delta > 4 * 60_000L && delta <= 5 * 60_000L + 5_000L);
    }

    @Test
    public void aksiTunda_tidakHilangSaatHtmlSinkronisasiLagi() throws Exception {
        prepareMediaPlayer();
        long now = System.currentTimeMillis();
        AlarmScheduler.replaceAll(context, new JSONArray()); // belum ada jadwal tersinkron
        shadowAlarm.getScheduledAlarms().clear();
        AlarmScheduler.snooze(context, 1, "Rekap kas", "", "standard", 5 * 60_000L);
        assertEquals(1, AlarmScheduler.scheduledCount(context));

        // HTML mengirim jadwal baru (mis. habis edit kegiatan) -> alarm tunda TIDAK hilang.
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{2, now + 120_000L})));
        assertEquals(2, AlarmScheduler.scheduledCount(context));
        assertEquals(2, futureAlarmCount());

        // Sinkronisasi ketiga: jadwal HTML berganti lagi, alarm tunda tetap satu-satunya tambahan.
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{3, now + 180_000L})));
        assertEquals(2, AlarmScheduler.scheduledCount(context));
        assertEquals(2, futureAlarmCount());
    }

    @Test
    public void aksiMatikan_menghentikanSuaraDanMenghapusNotifikasi() {
        prepareMediaPlayer();
        long at = System.currentTimeMillis() + 30_000L;
        seedAlarmFromStore(at, "Rekap kas", "standard");

        Intent ring = new Intent(context, AlarmReceiver.class)
                .putExtra(AlarmScheduler.EXTRA_ID, 7100)
                .putExtra(AlarmScheduler.EXTRA_TITLE, "Rekap kas")
                .putExtra(AlarmScheduler.EXTRA_BODY, "Sekarang")
                .putExtra(AlarmScheduler.EXTRA_SOUND, "standard");
        new AlarmReceiver().onReceive(context, ring);
        Intent svc = shadowApp().getNextStartedService();
        AlarmService service = Robolectric.buildService(AlarmService.class, svc).create().startCommand(0, 0).get();
        assertEquals(1, AlarmService.playCount);

        Intent stop = new Intent(context, AlarmService.class)
                .setAction(AlarmService.ACTION_STOP)
                .putExtra(AlarmScheduler.EXTRA_ID, 7100)
                .putExtra(AlarmScheduler.EXTRA_TITLE, "Rekap kas")
                .putExtra(AlarmScheduler.EXTRA_SOUND, "standard");
        service.onStartCommand(stop, 0, 0);

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        boolean stillThere = false;
        for (StatusBarNotification sbn : nm.getActiveNotifications()) {
            if (sbn.getId() == 7100) stillThere = true;
        }
        assertFalse("notifikasi alarm harus hilang setelah Matikan", stillThere);
    }

    // ------------------------------------------------------------------ 6. klik notifikasi -> tab

    @Test
    public void klikNotifikasi_membukaTabTerkait() {
        Context c = ApplicationProvider.getApplicationContext();
        PendingIntent kegiatan = Notifications.openTabIntent(c, 1, "standard");
        PendingIntent adzan = Notifications.openTabIntent(c, 2, "adzan");

        Intent i1 = Shadows.shadowOf(kegiatan).getSavedIntent();
        Intent i2 = Shadows.shadowOf(adzan).getSavedIntent();
        assertEquals("agenda", i1.getStringExtra(MainActivity.EXTRA_OPEN_TAB));
        assertEquals("sholat", i2.getStringExtra(MainActivity.EXTRA_OPEN_TAB));
        assertEquals(MainActivity.class.getName(), i1.getComponent().getClassName());
    }

    // ------------------------------------------------------------------ 7. bootstrap saat app dibuka

    @Test
    public void appDibuka_memasangUlangJadwalTersimpan() {
        long now = System.currentTimeMillis();
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{1, now + 90_000L, 2, now + 180_000L})));
        shadowAlarm.getScheduledAlarms().clear();

        AlarmScheduler.scheduleStored(context);
        assertEquals(2, shadowAlarm.getScheduledAlarms().size());
    }

    @Test
    public void statusIzin_danChannelDibuat() {
        Notifications.ensureChannels(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        assertNotNull(nm.getNotificationChannel(AlarmService.CHANNEL_ACTIVITY));
        assertNotNull(nm.getNotificationChannel(AlarmService.CHANNEL_ADZAN));
        String status = new AndroidBridge(Robolectric.buildActivity(MainActivity.class).get()).getStatus();
        assertTrue(status.contains("exactAlarm"));
        assertTrue(status.contains("notifications"));
    }

    // ------------------------------------------------------------------ PDF & jembatan baru

    @Test
    public void bridge_mengeksporLaporanPdfLewatPrintManager() {
        MainActivity act = Robolectric.buildActivity(MainActivity.class).get();
        AndroidBridge bridge = new AndroidBridge(act);

        // Nama berkas dibersihkan dari karakter terlarang / garis miring.
        String name = bridge.exportPdf("<html><body><h1>Laporan PKL</h1></body></html>", "Laporan PKL/Uji: 2026");
        assertEquals("Laporan-PKL-Uji--2026", name);
        assertEquals("Laporan", bridge.exportPdf("<html></html>", "   "));

        // Render dokumen di WebView lalu serahkan ke PrintManager (dipanggil di UI thread).
        // PrintManager di Robolectric hanya perlu tidak melempar; pemilihan "Simpan sebagai PDF"
        // dilakukan pengguna di dialog cetak Android.
        org.robolectric.shadows.ShadowLooper.idleMainLooper();
        assertNotNull(act.getSystemService(Context.PRINT_SERVICE));
    }

    @Test
    public void bridge_salinTeks() {
        MainActivity act = Robolectric.buildActivity(MainActivity.class).get();
        new AndroidBridge(act).copyText("Laporan PKL");
        android.content.ClipboardManager cm = (android.content.ClipboardManager)
                act.getSystemService(Context.CLIPBOARD_SERVICE);
        assertNotNull(cm.getPrimaryClip());
        assertEquals("Laporan PKL", cm.getPrimaryClip().getItemAt(0).getText().toString());
    }

    @Test
    public void bridge_menyimpanCadanganKeUnduhanDanNamaBerkasAman() throws Exception {
        // Penulisan berkas diuji langsung ke folder sementara (tanpa MediaStore/layanan sistem).
        // java.io saja (desugaring java.nio pada minSdk 22 tidak dijamin di unit test).
        String dir = new java.io.File(System.getProperty("java.io.tmpdir"),
                "cadangan-uji-" + System.nanoTime()).getAbsolutePath();
        java.io.File hasil = AndroidBridge.writeFile(dir, "cadangan-syarif.json", "{\"a\":1}".getBytes("UTF-8"));
        assertTrue(hasil.isFile());
        byte[] isi = new byte[(int) hasil.length()];
        java.io.FileInputStream in = new java.io.FileInputStream(hasil);
        assertEquals(7, in.read(isi));
        in.close();
        assertEquals("{\"a\":1}", new String(isi, "UTF-8"));
        assertTrue(hasil.delete());
        assertFalse(hasil.exists());

        // Nama berkas dibersihkan dari karakter terlarang dan selalu berekstensi .json.
        assertEquals("cadangan-syarif-2026-12-02", AndroidBridge.safeFileName("cadangan syarif/2026:12:02"));
        assertEquals("Laporan", AndroidBridge.safeFileName("   "));

        // Jembatan tetap mengembalikan nama berkas yang dipakai (bukan crash) di perangkat uji.
        MainActivity act = Robolectric.buildActivity(MainActivity.class).get();
        AndroidBridge bridge = new AndroidBridge(act);
        String name = bridge.saveDataFile("{\"transactions\":[]}", "cadangan syarif 2026-12-02.json");
        assertNotNull(name);
        assertTrue("nama berkas harus .json, dapat: " + name, name.toLowerCase().endsWith(".json"));
    }

    @Test
    public void bridge_memilihBerkasCadanganTanpaCrash() {
        MainActivity act = Robolectric.buildActivity(MainActivity.class).get();
        new AndroidBridge(act).loadDataFile();
        org.robolectric.shadows.ShadowLooper.idleMainLooper();
        // Tujuan Intent harus ACTION_OPEN_DOCUMENT (pemilih berkas sistem, tanpa izin storage).
        android.content.Intent started = org.robolectric.Shadows.shadowOf(act).getNextStartedActivity();
        assertNotNull(started);
        assertEquals(android.content.Intent.ACTION_OPEN_DOCUMENT, started.getAction());
    }

    @Test
    public void bridge_statusMenyertakanJumlahJadwal() {
        long now = System.currentTimeMillis();
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{1, now + 60_000L})));
        String status = new AndroidBridge(Robolectric.buildActivity(MainActivity.class).get()).getStatus();
        assertTrue(status.contains("\"scheduled\""));
        assertTrue(status.contains("\"nextAlarm\""));
    }


    // ------------------------------------------------------------------ 6. notifikasi tidak hilang / suara berhenti

    @Test
    public void notifikasiAlarm_tidakBisaDihilangkanDanTombolMatikanSelaluAda() {
        prepareMediaPlayer();
        long at = System.currentTimeMillis() + 60_000L;
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{8801, at})));

        Intent fired = new Intent(context, AlarmReceiver.class)
                .putExtra(AlarmScheduler.EXTRA_ID, 8801)
                .putExtra(AlarmScheduler.EXTRA_TITLE, "Adzan Maghrib")
                .putExtra(AlarmScheduler.EXTRA_BODY, "Cirebon · Pukul 17:54")
                .putExtra(AlarmScheduler.EXTRA_SOUND, "adzan");
        new AlarmReceiver().onReceive(context, fired);
        Intent svc = shadowApp().getNextStartedService();
        Robolectric.buildService(AlarmService.class, svc).create().startCommand(0, 0).get();

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        Notification n = null;
        for (StatusBarNotification sbn : nm.getActiveNotifications()) {
            if (sbn.getId() == 8801) n = sbn.getNotification();
        }
        assertNotNull("notifikasi adzan harus tampil", n);
        assertTrue("notifikasi alarm harus ongoing (tidak bisa digeser hilang)", (n.flags & Notification.FLAG_ONGOING_EVENT) != 0);
        assertFalse("notifikasi alarm tidak boleh auto-cancel", (n.flags & Notification.FLAG_AUTO_CANCEL) != 0);
        boolean adaMatikan = false;
        for (Notification.Action a : n.actions) {
            if ("Matikan".equals(a.title.toString())) adaMatikan = true;
        }
        assertTrue("tombol Matikan wajib ada di notifikasi alarm/adzan", adaMatikan);
        assertTrue("service harus melaporkan sedang berbunyi", AlarmService.isRinging());

        // channel v2 tetap IMPORTANCE_HIGH walau channel v1 pernah diturunkan pengguna
        NotificationChannel ch = nm.getNotificationChannel(AlarmService.CHANNEL_ADZAN_V2);
        assertNotNull("channel adzan v2 harus dibuat", ch);
        assertEquals(NotificationManager.IMPORTANCE_HIGH, ch.getImportance());

        Robolectric.buildService(AlarmService.class).destroy();
    }

    @Test
    public void adzanSelesai_notifikasiMatikanTetapAdaAgarBisaDihentikan() {
        // Keluhan asli: "adzan berbunyi tetapi notifikasinya tidak ada, jadi tidak bisa
        // dimatikan, harus menunggu habis". Setelah audio selesai, service tidak boleh
        // langsung mati — notifikasi + tombol Matikan harus tetap ada.
        prepareMediaPlayer();
        long at = System.currentTimeMillis() + 60_000L;
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{9101, at})));

        Intent fired = new Intent(context, AlarmReceiver.class)
                .putExtra(AlarmScheduler.EXTRA_ID, 9101)
                .putExtra(AlarmScheduler.EXTRA_TITLE, "Adzan Subuh")
                .putExtra(AlarmScheduler.EXTRA_BODY, "Cirebon · Pukul 04:12")
                .putExtra(AlarmScheduler.EXTRA_SOUND, "adzan");
        new AlarmReceiver().onReceive(context, fired);
        Intent svc = shadowApp().getNextStartedService();
        AlarmService service = Robolectric.buildService(AlarmService.class, svc).create().startCommand(0, 0).get();

        // tiru audio adzan selesai (memanggil callback internal service)
        invokeAudioFinished(service);

        // tidak lagi berbunyi ...
        assertFalse("setelah audio selesai isRinging() harus false", AlarmService.isRinging());
        // ... tetapi notifikasi dengan tombol Matikan tetap ada
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        Notification n = null;
        for (StatusBarNotification sbn : nm.getActiveNotifications()) {
            if (sbn.getId() == 9101) n = sbn.getNotification();
        }
        assertNotNull("notifikasi kontrol harus tetap tampil setelah audio selesai", n);
        boolean adaMatikan = false;
        for (Notification.Action a : n.actions) {
            if ("Matikan".equals(a.title.toString())) adaMatikan = true;
        }
        assertTrue("tombol Matikan harus tetap ada setelah adzan selesai", adaMatikan);
        assertTrue("notifikasi kontrol tetap tidak bisa digeser hilang",
                (n.flags & Notification.FLAG_ONGOING_EVENT) != 0);

        Robolectric.buildService(AlarmService.class).destroy();
    }

    @Test
    public void klikNotifikasiMembawaIdAlarm_agarPanelMatikanMuncul() {
        // Bug: intent klik notifikasi tidak membawa EXTRA_ID sehingga MainActivity tidak
        // tahu ada alarm berbunyi -> panel Matikan tidak pernah tampil.
        PendingIntent pi = Notifications.openTabIntent(context, 9501, "adzan", "Adzan Isya", "Cirebon");
        Intent saved = Shadows.shadowOf(pi).getSavedIntent();
        assertEquals(9501, saved.getIntExtra(AlarmScheduler.EXTRA_ID, 0));
        assertEquals("adzan", saved.getStringExtra(AlarmScheduler.EXTRA_SOUND));
        assertEquals("Adzan Isya", saved.getStringExtra(AlarmScheduler.EXTRA_TITLE));

        // Panel mode "suara sudah selesai" hanya punya tombol Matikan (besar, mudah ditekan).
        android.widget.LinearLayout panel = AlarmOverlay.build(context, "Adzan Isya", "", "adzan",
                () -> { }, () -> { }, false);
        assertNotNull("tombol Matikan wajib ada di panel", AlarmOverlay.findStopButton(panel));
        // baris tombol adalah anak terakhir panel; pada mode kontrol hanya Matikan di dalamnya
        android.widget.LinearLayout row = (android.widget.LinearLayout) panel.getChildAt(panel.getChildCount() - 1);
        assertEquals("panel mode kontrol hanya menyisakan tombol Matikan", 1, row.getChildCount());
    }

    @Test
    public void statusMelaporkanIzinLayarPenuh() {
        String status = new AndroidBridge(Robolectric.buildActivity(MainActivity.class).get()).getStatus();
        assertTrue("status harus memuat fullScreen", status.contains("\"fullScreen\""));
        assertTrue("status harus memuat ringing", status.contains("\"ringing\""));
    }

    @Test
    public void tombolMatikanDariApp_menghentikanSuaraDanMenandaiTidakBerbunyi() {
        prepareMediaPlayer();
        long at = System.currentTimeMillis() + 60_000L;
        AlarmScheduler.replaceAll(context, parse(jsonFor(new long[]{9901, at})));

        Intent fired = new Intent(context, AlarmReceiver.class)
                .putExtra(AlarmScheduler.EXTRA_ID, 9901)
                .putExtra(AlarmScheduler.EXTRA_TITLE, "Cek stok")
                .putExtra(AlarmScheduler.EXTRA_BODY, "Sekarang")
                .putExtra(AlarmScheduler.EXTRA_SOUND, "standard");
        new AlarmReceiver().onReceive(context, fired);
        Intent svc = shadowApp().getNextStartedService();
        Intent ringIntent = new Intent(svc);
        AlarmService service = Robolectric.buildService(AlarmService.class, ringIntent)
                .create().startCommand(0, 0).get();
        assertTrue(AlarmService.isRinging());

        // Tombol "Matikan" di aplikasi -> ACTION_STOP dikirim ke service yang sama
        Intent stop = new Intent(context, AlarmService.class).setAction(AlarmService.ACTION_STOP);
        service.onStartCommand(stop, 0, 1);
        assertFalse("alarm harus berhenti setelah Matikan", AlarmService.isRinging());

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        for (StatusBarNotification sbn : nm.getActiveNotifications()) {
            assertTrue("notifikasi alarm harus hilang setelah dimatikan", sbn.getId() != 9901);
        }
        Robolectric.buildService(AlarmService.class).destroy();
    }

    @Test
    public void statusMenyertakanKesehatanNotifikasi() {
        AndroidBridge bridge = new AndroidBridge(Robolectric.buildActivity(MainActivity.class).get());
        String status = bridge.getStatus();
        assertTrue("status harus memuat channelBlocked", status.contains("\"channelBlocked\""));
        assertTrue("status harus memuat ringing", status.contains("\"ringing\""));
    }

    @Test
    public void panelMatikanAlarm_tampilDanTombolnyaBekerja() {
        // Panel ini yang muncul di atas WebView saat app dibuka dari notifikasi alarm.
        final boolean[] stopped = {false};
        final boolean[] snoozed = {false};
        android.widget.LinearLayout panel = AlarmOverlay.build(context, "Adzan Isya", "Cirebon · 19:07",
                "adzan", () -> stopped[0] = true, () -> snoozed[0] = true);

        assertNotNull("panel harus punya tag penanda", panel.getTag());
        assertEquals(AlarmOverlay.TAG_VIEW, panel.getTag());
        // label + judul + isi + baris tombol
        assertTrue("panel harus berisi judul & dua tombol", panel.getChildCount() >= 4);

        android.view.View stop = AlarmOverlay.findStopButton(panel);
        assertNotNull("tombol Matikan wajib ada", stop);
        assertEquals("Matikan", ((android.widget.Button) stop).getText().toString());
        stop.performClick();
        assertTrue("tombol Matikan harus menjalankan aksi berhenti", stopped[0]);

        android.view.View snooze = panel.findViewWithTag("alarm-snooze");
        assertNotNull("tombol Tunda 5 menit wajib ada", snooze);
        snooze.performClick();
        assertTrue("tombol Tunda harus menjadwalkan tunda", snoozed[0]);
    }

    // ------------------------------------------------------------------ util

    private org.json.JSONArray parse(String json) {
        try {
            return new JSONArray(json);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    /** Daftarkan sumber data agar MediaPlayer (shadow) bisa prepare/start tanpa file asli. */
    private void prepareMediaPlayer() {
        register("alarm", 9_000);
        register("adzan", 120_000);
    }

    /** Memanggil handler internal "audio selesai" (private) untuk menguji perilaku kontrol. */
    private void invokeAudioFinished(AlarmService service) {
        try {
            java.lang.reflect.Method m = AlarmService.class.getDeclaredMethod("onAudioFinished");
            m.setAccessible(true);
            m.invoke(service);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private void register(String rawName, int durationMs) {
        int resId = context.getResources().getIdentifier(rawName, "raw", context.getPackageName());
        assertTrue("res/raw/" + rawName + " harus ikut terpaket", resId != 0);
        android.net.Uri uri = android.net.Uri.parse("android.resource://com.syarif.workspace/" + resId);
        ShadowMediaPlayer.addMediaInfo(DataSource.toDataSource(context, uri), new MediaInfo(durationMs, 0));
    }
}
