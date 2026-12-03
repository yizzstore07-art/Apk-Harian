package com.syarif.workspace;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Foreground service bertipe mediaPlayback: memutar suara alarm/adzan dan menampilkan
 * notifikasi dengan aksi "Tunda 5 menit" dan "Matikan".
 *
 * <p>Suara terpisah: adzan memakai {@code res/raw/adzan.mp3}, alarm kegiatan memakai
 * {@code res/raw/alarm.mp3} (diputar berulang sampai dimatikan / batas waktu).
 */
public class AlarmService extends Service {

    private static final String TAG = "AlarmService";

    static final String ACTION_RING = "com.syarif.workspace.action.RING";
    static final String ACTION_STOP = "com.syarif.workspace.action.STOP";
    static final String ACTION_SNOOZE = "com.syarif.workspace.action.SNOOZE";

    static final String EXTRA_ORIGINAL_ID = "originalId";

    static final String CHANNEL_ACTIVITY = "kegiatan_channel_v1";
    static final String CHANNEL_ADZAN = "adzan_channel_v1";
    /** Channel baru: tetap IMPORTANCE_HIGH walau channel v1 pernah diturunkan pengguna. */
    static final String CHANNEL_ACTIVITY_V2 = "kegiatan_alarm_v2";
    static final String CHANNEL_ADZAN_V2 = "adzan_alarm_v2";

    private static final int REQUIRED_NOTIFICATION_ID = 7101; // notifikasi foreground wajib
    private static final long SNOOZE_MS = 5 * 60 * 1000L;
    private static final long MAX_STANDARD_MS = 60 * 1000L;   // alarm kegiatan berhenti sendiri
    /** Batas keras pengaman: apa pun yang terjadi, audio berhenti sendiri setelah ini. */
    private static final long MAX_ADZAN_MS = 10 * 60 * 1000L;
    /**
     * Berapa lama notifikasi "Matikan" tetap tersedia setelah suara selesai.
     *
     * <p>Ini memperbaiki keluhan "notifikasinya tidak ada, jadi tidak bisa dimatikan":
     * dulu service langsung berhenti saat audio habis sehingga tombol Matikan ikut hilang.
     * Sekarang notifikasi alarm bertahan (tanpa suara) sampai pengguna menekan Matikan
     * atau setelah lama ini.
     */
    private static final long KEEP_CONTROLS_MS = 3 * 60 * 1000L;

    private MediaPlayer player;
    private PowerManager.WakeLock wakeLock;
    private Vibrator vibrator;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable autoStop;
    private boolean ringing;
    /** True selama audio benar-benar diputar (dipakai diagnosa "apakah masih berbunyi"). */
    private static volatile boolean soundPlaying = false;

    /** Instrumentasi untuk unit test: suara terakhir yang diputar & jumlah pemutaran. */
    static volatile String lastPlayedSound = "";
    static volatile int playCount = 0;

    private int alarmId = 7000;
    private String title = "Pengingat";
    private String body = "";
    private String soundType = AlarmScheduler.SOUND_STANDARD;

    // ------------------------------------------------------------------ entry points

    /** Dipanggil dari {@link AlarmReceiver} saat alarm berbunyi. */
    static void start(Context context, Intent alarmIntent) {
        Intent svc = new Intent(context, AlarmService.class)
                .setAction(ACTION_RING)
                .putExtras(alarmIntent);
        ContextCompat.startForegroundService(context, svc);
    }

    /**
     * Fallback bila foreground service ditolak sistem (mis. kebijakan baterai OEM):
     * tetap tampilkan notifikasi alarm supaya pengguna tidak kehilangan pengingat.
     */
    static void postFallbackNotification(Context context, Intent alarmIntent) {
        int id = alarmIntent.getIntExtra(AlarmScheduler.EXTRA_ID, 7000);
        String t = alarmIntent.getStringExtra(AlarmScheduler.EXTRA_TITLE);
        String b = alarmIntent.getStringExtra(AlarmScheduler.EXTRA_BODY);
        String s = alarmIntent.getStringExtra(AlarmScheduler.EXTRA_SOUND);
        Notifications.showAlarm(context, id, t == null ? "Pengingat" : t, b == null ? "" : b,
                AlarmScheduler.normalizeSound(s), context.getString(R.string.notif_action_stop));
    }

    /** Apakah ada alarm yang sedang berbunyi (dipakai tombol Matikan & jembatan web). */
    private static volatile boolean active = false;

    static boolean isRinging() {
        return soundPlaying;
    }

    /** Dihentikan dari UI aplikasi (bukan dari notifikasi). */
    static void stopAlarm(Context context) {
        Intent svc = new Intent(context, AlarmService.class).setAction(ACTION_STOP);
        try {
            // startService (bukan startForegroundService): perintah berhenti tidak wajib
            // menampilkan notifikasi foreground, jadi aman walau service belum berjalan.
            context.startService(svc);
        } catch (Exception e) {
            context.stopService(new Intent(context, AlarmService.class));
        }
    }

    /** Tunda 5 menit dari UI aplikasi. */
    static void snoozeFromUi(Context context, int id, String title, String body, String soundType) {
        AlarmScheduler.snooze(context, id, title, body, soundType, SNOOZE_MS);
        stopAlarm(context);
    }

    /** Menghapus notifikasi alarm tertentu (dipakai saat jadwal dibatalkan). */
    static void dismissNotification(Context context, int id) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(id);
        } catch (Exception ignored) {
            // dipanggil juga dari konteks direct-boot (BootReceiver) sebelum pengguna unlock
        }
    }

    // ------------------------------------------------------------------ lifecycle

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        Notifications.ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            // Pengguna menekan "Matikan": suara berhenti dan notifikasi alarm dihapus.
            stopRinging(-1);
            return START_NOT_STICKY;
        }
        if (ACTION_SNOOZE.equals(action)) {
            handleSnooze();
            return START_NOT_STICKY;
        }
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        alarmId = intent.getIntExtra(AlarmScheduler.EXTRA_ID, 7000);
        String t = intent.getStringExtra(AlarmScheduler.EXTRA_TITLE);
        String b = intent.getStringExtra(AlarmScheduler.EXTRA_BODY);
        title = (t == null || t.trim().isEmpty()) ? "Pengingat" : t;
        body = b == null ? "" : b;
        soundType = AlarmScheduler.normalizeSound(intent.getStringExtra(AlarmScheduler.EXTRA_SOUND));

        ring();
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        releaseAudio();
        handler.removeCallbacksAndMessages(null);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    private boolean isAdzan() {
        return AlarmScheduler.SOUND_ADZAN.equals(soundType);
    }

    // ------------------------------------------------------------------ aksi notifikasi

    private void handleSnooze() {
        AlarmScheduler.snooze(this, alarmId, title, body, soundType, SNOOZE_MS);
        stopRinging(-1);
    }

    private PendingIntent actionIntent(String action, int requestCode) {
        Intent i = new Intent(this, AlarmService.class)
                .setAction(action)
                .putExtra(AlarmScheduler.EXTRA_ID, alarmId)
                .putExtra(AlarmScheduler.EXTRA_TITLE, title)
                .putExtra(AlarmScheduler.EXTRA_BODY, body)
                .putExtra(AlarmScheduler.EXTRA_SOUND, soundType)
                .setData(Uri.parse("syarif://alarm/" + alarmId + "/" + action));
        return PendingIntent.getService(this, requestCode, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private int foregroundType() {
        return Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0;
    }

    // ------------------------------------------------------------------ bunyi alarm

    private void ring() {
        Notifications.ensureChannels(this);
        releaseAudio();
        ringing = true;
        soundPlaying = true;
        active = true;

        Notification n = Notifications.buildAlarm(this, alarmId, title, body, soundType,
                actionIntent(ACTION_SNOOZE, 1), actionIntent(ACTION_STOP, 2), true);
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(REQUIRED_NOTIFICATION_ID, n, foregroundType());
        } else {
            startForeground(REQUIRED_NOTIFICATION_ID, n);
        }
        // Notifikasi alarm sebenarnya (id = alarmId) juga dipasang agar tombol aksi & tab terbuka.
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(alarmId, n);

        acquireWakeLock();
        startPlayer();
        startVibration();

        // Pengaman: bunyi alarm kegiatan maksimal 60 detik, adzan maksimal 10 menit.
        // Setelah itu suara berhenti sendiri (bukan service-nya) — notifikasi dengan
        // tombol Matikan tetap ada lewat onAudioFinished()/timer di bawah.
        autoStop = new Runnable() {
            @Override
            public void run() {
                // Suara berhenti; notifikasi + tombol "Matikan" tetap tampil.
                onAudioFinished();
            }
        };
        handler.postDelayed(autoStop, isAdzan() ? MAX_ADZAN_MS : MAX_STANDARD_MS);
    }

    private void acquireWakeLock() {
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "syarif:alarm");
                wakeLock.setReferenceCounted(false);
            }
        }
        if (wakeLock != null && !wakeLock.isHeld()) {
            wakeLock.acquire(10 * 60 * 1000L);
        }
    }

    private Uri soundUri() {
        String name = isAdzan() ? "adzan" : "alarm";
        int resId = getResources().getIdentifier(name, "raw", getPackageName());
        if (resId != 0) {
            return Uri.parse("android.resource://" + getPackageName() + "/" + resId);
        }
        Uri fallback = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (fallback == null) fallback = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        return fallback;
    }

    private void startPlayer() {
        try {
            Uri uri = soundUri();
            player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build());
            player.setDataSource(this, uri);
            // Suara adzan diputar sekali sampai selesai, alarm kegiatan berulang.
            player.setLooping(!isAdzan());
            player.setVolume(1f, 1f);
            // Audio selesai / gagal: HENTIKAN SUARA, tetapi notifikasi dengan tombol
            // "Matikan" tetap tampil supaya pengguna tidak terjebak tanpa kontrol.
            player.setOnCompletionListener(mp -> onAudioFinished());
            player.setOnErrorListener((mp, what, extra) -> {
                onAudioFinished();
                return true;
            });
            player.prepare();
            player.start();
            lastPlayedSound = isAdzan() ? "adzan" : "standard";
            playCount++;
        } catch (Exception e) {
            // Suara gagal (mis. file tidak terbaca): notifikasi + getaran tetap jalan.
            player = null;
        }
    }

    /**
     * Suara adzan/alarm selesai (atau gagal diputar): suara & getaran dihentikan,
     * tetapi service + notifikasi kontrol tetap hidup sebentar agar tombol "Matikan"
     * masih bisa ditekan. Tanpa ini, notifikasi hilang lebih dulu daripada suara
     * (mis. HP lambat / adzan panjang) sehingga pengguna merasa "tidak ada notifikasi".
     */
    private void onAudioFinished() {
        if (!ringing) return;
        soundPlaying = false;
        releasePlayerOnly();
        stopVibrationOnly();
        // Notifikasi berubah jadi info (bukan alarm lagi) tetapi tetap non-ongoing removal;
        // tombol "Matikan" tetap ada sampai pengguna menekannya atau waktu habis.
        Notification n = Notifications.buildAlarm(this, alarmId, title, body, soundType,
                actionIntent(ACTION_SNOOZE, 1), actionIntent(ACTION_STOP, 2), false);
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        try {
            if (nm != null) nm.notify(alarmId, n);
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(REQUIRED_NOTIFICATION_ID, n, foregroundType());
            } else {
                startForeground(REQUIRED_NOTIFICATION_ID, n);
            }
        } catch (Exception ignored) {
        }
        if (autoStop != null) handler.removeCallbacks(autoStop);
        autoStop = new Runnable() {
            @Override
            public void run() {
                if (ringing) stopRinging(-1);
            }
        };
        handler.postDelayed(autoStop, KEEP_CONTROLS_MS);
    }

    private void releasePlayerOnly() {
        if (player != null) {
            try {
                if (player.isPlaying()) player.stop();
            } catch (Exception ignored) {
            }
            try {
                player.release();
            } catch (Exception ignored) {
            }
            player = null;
        }
    }

    private void stopVibrationOnly() {
        if (vibrateRunnable != null) {
            handler.removeCallbacks(vibrateRunnable);
            vibrateRunnable = null;
        }
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {
            }
            vibrator = null;
        }
    }

    private Runnable vibrateRunnable;

    private void startVibration() {
        vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        if (vibrator == null || !vibrator.hasVibrator()) return;
        final long[] pattern = isAdzan()
                ? new long[]{0, 400, 600}
                : new long[]{0, 600, 400, 600, 400};
        // Pola satu kali, diulang sendiri lewat Handler: getaran pasti berhenti saat
        // alarm dimatikan (waveform berulang bawaan tidak selalu bisa dibatalkan OEM).
        if (vibrateRunnable != null) handler.removeCallbacks(vibrateRunnable);
        vibrateRunnable = new Runnable() {
            @Override
            public void run() {
                if (!ringing || vibrator == null) return;
                try {
                    if (Build.VERSION.SDK_INT >= 26) {
                        vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1));
                    } else {
                        vibrator.vibrate(pattern, -1);
                    }
                } catch (Exception ignored) {
                }
                handler.postDelayed(this, 3000);
            }
        };
        vibrateRunnable.run();
    }

    private void releaseAudio() {
        if (autoStop != null) {
            handler.removeCallbacks(autoStop);
            autoStop = null;
        }
        if (player != null) {
            try {
                if (player.isPlaying()) player.stop();
            } catch (Exception ignored) {
            }
            try {
                player.release();
            } catch (Exception ignored) {
            }
            player = null;
        }
        if (vibrateRunnable != null) {
            handler.removeCallbacks(vibrateRunnable);
            vibrateRunnable = null;
        }
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {
            }
            vibrator = null;
        }
    }

    /**
     * Menghentikan alarm.
     *
     * @param remainingImportance bila >= 0, notifikasi tetap ada dengan tingkat kepentingan
     *                            tersebut (riwayat); bila -1 notifikasi dihapus (aksi pengguna).
     */
    private void stopRinging(int remainingImportance) {
        boolean wasRinging = ringing;
        ringing = false;
        soundPlaying = false;
        active = false;
        releaseAudio();
        if (vibrateRunnable != null) {
            handler.removeCallbacks(vibrateRunnable);
            vibrateRunnable = null;
        }
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (wasRinging) {
            if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
            else stopForeground(true);
        }
        if (nm != null) {
            nm.cancel(REQUIRED_NOTIFICATION_ID);
            nm.cancel(alarmId);
            if (remainingImportance >= 0) {
                nm.notify(alarmId, Notifications.buildHistory(this, alarmId, title, body, soundType));
            }
        }
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        stopSelf();
    }
}
