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
    }

    static String channelIdFor(String soundType) {
        return AlarmScheduler.SOUND_ADZAN.equals(soundType)
                ? AlarmService.CHANNEL_ADZAN
                : AlarmService.CHANNEL_ACTIVITY;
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
                .setOngoing(true)
                .setWhen(System.currentTimeMillis())
                .setShowWhen(true);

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
