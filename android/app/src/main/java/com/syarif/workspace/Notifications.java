package com.syarif.workspace;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;

/** Dua notification channel (kegiatan & adzan) dan pembangun notifikasi alarm. */
final class Notifications {

    /** Nama channel penting, jangan diubah tanpa migrasi (pengaturan suara pengguna). */
    static final String KEY_ACTIVITY = "kegiatan";
    static final String KEY_ADZAN = "adzan";

    private Notifications() {
    }

    /** Membuka layar pengaturan notifikasi aplikasi ini (Android 8+). */
    static void openNotificationSettings(Context context) {
        try {
            Intent i;
            if (Build.VERSION.SDK_INT >= 26) {
                i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.getPackageName());
            } else {
                i = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + context.getPackageName()));
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(i);
        } catch (Exception ignored) {
        }
    }

    static synchronized void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        // Suara alarm diputar sendiri oleh AlarmService (supaya bisa berulang & berhenti
        // terkontrol), jadi channel dibuat tanpa nada notifikasi.
        NotificationChannel kegiatan = new NotificationChannel(
                AlarmService.CHANNEL_ACTIVITY,
                context.getString(R.string.channel_kegiatan_name),
                NotificationManager.IMPORTANCE_HIGH);
        kegiatan.setDescription(context.getString(R.string.channel_kegiatan_desc));
        kegiatan.setSound(null, null);
        kegiatan.enableVibration(false);
        kegiatan.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        kegiatan.setBypassDnd(true);

        NotificationChannel adzan = new NotificationChannel(
                AlarmService.CHANNEL_ADZAN,
                context.getString(R.string.channel_adzan_name),
                NotificationManager.IMPORTANCE_HIGH);
        adzan.setDescription(context.getString(R.string.channel_adzan_desc));
        adzan.setSound(null, null);
        adzan.enableVibration(false);
        adzan.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);

        nm.createNotificationChannel(kegiatan);
        nm.createNotificationChannel(adzan);

        // Channel versi 2: dipakai bila pengguna pernah menurunkan/mematikan channel
        // versi 1 (mis. tidak sengaja di "Pengaturan notifikasi"). Versi baru selalu
        // kembali ke IMPORTANCE_HIGH sehingga notifikasi alarm muncul lagi.
        NotificationChannel kegiatanV2 = new NotificationChannel(
                AlarmService.CHANNEL_ACTIVITY_V2,
                context.getString(R.string.channel_kegiatan_name),
                NotificationManager.IMPORTANCE_HIGH);
        kegiatanV2.setDescription(context.getString(R.string.channel_kegiatan_desc));
        kegiatanV2.setSound(null, null);
        kegiatanV2.enableVibration(false);
        kegiatanV2.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        kegiatanV2.setBypassDnd(true);
        kegiatanV2.setShowBadge(true);

        NotificationChannel adzanV2 = new NotificationChannel(
                AlarmService.CHANNEL_ADZAN_V2,
                context.getString(R.string.channel_adzan_name),
                NotificationManager.IMPORTANCE_HIGH);
        adzanV2.setDescription(context.getString(R.string.channel_adzan_desc));
        adzanV2.setSound(null, null);
        adzanV2.enableVibration(false);
        adzanV2.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        adzanV2.setBypassDnd(true);
        adzanV2.setShowBadge(true);

        nm.createNotificationChannel(kegiatanV2);
        nm.createNotificationChannel(adzanV2);
    }

    /**
     * True bila channel alarm versi 2 dimatikan pengguna di pengaturan Android.
     * Dipakai aplikasi untuk memberi tahu pengguna (penyebab notifikasi tidak muncul).
     */
    static boolean isChannelBlocked(Context context) {
        if (Build.VERSION.SDK_INT < 26) return false;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return false;
        NotificationChannel ch = nm.getNotificationChannel(AlarmService.CHANNEL_ADZAN_V2);
        return ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    static String channelIdFor(String soundType) {
        return AlarmScheduler.SOUND_ADZAN.equals(soundType)
                ? AlarmService.CHANNEL_ADZAN_V2
                : AlarmService.CHANNEL_ACTIVITY_V2;
    }

    /** Notifikasi yang membuka tab terkait saat diketuk (agenda untuk kegiatan, sholat untuk adzan). */
    static PendingIntent openTabIntent(Context context, int alarmId, String soundType) {
        String tab = AlarmScheduler.SOUND_ADZAN.equals(soundType) ? "sholat" : "agenda";
        Intent open = new Intent(context, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse("syarif://open/" + tab + "/" + alarmId))
                .putExtra(MainActivity.EXTRA_OPEN_TAB, tab)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP
                        | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, alarmId, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Notification buildAlarm(Context context, int alarmId, String title, String body,
                                   String soundType, PendingIntent snooze, PendingIntent stop,
                                   boolean fullScreen) {
        ensureChannels(context);
        PendingIntent open = openTabIntent(context, alarmId, soundType);
        boolean adzan = AlarmScheduler.SOUND_ADZAN.equals(soundType);

        NotificationCompat.Builder b = new NotificationCompat.Builder(context, channelIdFor(soundType))
                .setSmallIcon(R.drawable.ic_stat_alarm)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setColor(adzan ? 0xFF059669 : 0xFF18181B)
                .setContentIntent(open)
                .setAutoCancel(false)
                // Ongoing + no-clear: notifikasi alarm tidak bisa digeser hilang,
                // jadi tombol "Matikan" selalu bisa dijangkau selama suara berbunyi.
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setLocalOnly(false)
                .setWhen(System.currentTimeMillis())
                .setShowWhen(true)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .addExtras(new android.os.Bundle());

        if (!adzan) {
            b.addAction(R.drawable.ic_stat_snooze, context.getString(R.string.notif_action_snooze), snooze);
        }
        b.addAction(R.drawable.ic_stat_stop, context.getString(R.string.notif_action_stop), stop);

        if (fullScreen) {
            b.setFullScreenIntent(open, true);
        }
        return b.build();
    }

    /** Notifikasi biasa (riwayat setelah alarm selesai) tanpa aksi. */
    static Notification buildHistory(Context context, int alarmId, String title, String body,
                                     String soundType) {
        return new NotificationCompat.Builder(context, channelIdFor(soundType))
                .setSmallIcon(R.drawable.ic_stat_alarm)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setContentIntent(openTabIntent(context, alarmId, soundType))
                .setAutoCancel(true)
                .build();
    }

    /** Notifikasi umum dari window.Android.showNotification(title, body). */
    static void showAlarm(Context context, int id, String title, String body, String soundType,
                          String stopLabel) {
        ensureChannels(context);
        NotificationCompat.Builder b = new NotificationCompat.Builder(context, channelIdFor(soundType))
                .setSmallIcon(R.drawable.ic_stat_alarm)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(openTabIntent(context, id, soundType))
                .setAutoCancel(true);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(id, b.build());
    }
}
