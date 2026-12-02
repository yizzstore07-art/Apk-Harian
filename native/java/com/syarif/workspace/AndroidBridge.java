package com.syarif.workspace;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

/**
 * Objek yang diekspos ke HTML sebagai {@code window.Android}.
 *
 * <p>Nama metode sengaja sama dengan yang sudah dipanggil HTML asli:
 * {@code syncAlarms(json)}, {@code showNotification(title, body)},
 * {@code requestNotificationPermission()}; ditambah helper izin/status yang dipakai
 * tombol pengaturan di app.
 */
public class AndroidBridge {

    private final Activity activity;

    public AndroidBridge(Activity activity) {
        this.activity = activity;
    }

    /** Penanda bahwa engine alarm native aktif (HTML memakai ini untuk melewati alarm JS). */
    @JavascriptInterface
    public boolean isNativeAlarmEngine() {
        return true;
    }

    /**
     * Menerima array {@code [{id,title,body,timestamp,soundType}]} dari HTML.
     * Seluruh jadwal lama dibatalkan lebih dulu, lalu jadwal baru dipasang sebagai
     * exact alarm native.
     *
     * @return jumlah jadwal yang dipasang, atau -1 bila JSON tidak valid.
     */
    @JavascriptInterface
    public int syncAlarms(String json) {
        try {
            org.json.JSONArray arr = new org.json.JSONArray(json == null ? "[]" : json);
            return AlarmScheduler.replaceAll(activity.getApplicationContext(), arr);
        } catch (Exception e) {
            return -1;
        }
    }

    /** Notifikasi langsung dari tombol tes ("test-" key) saat app terbuka. */
    @JavascriptInterface
    public void showNotification(String title, String body) {
        Context c = activity.getApplicationContext();
        Notifications.ensureChannels(c);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        int id = (int) (System.currentTimeMillis() % 100000);
        Intent open = new Intent(c, MainActivity.class)
                .putExtra(MainActivity.EXTRA_OPEN_TAB, "agenda")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        android.app.PendingIntent pi = android.app.PendingIntent.getActivity(c, id, open,
                android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, AlarmService.CHANNEL_ACTIVITY)
                .setSmallIcon(R.drawable.ic_stat_alarm)
                .setContentTitle(title == null ? "Pengingat" : title)
                .setContentText(body == null ? "" : body)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(pi)
                .setAutoCancel(true);
        try {
            nm.notify(id, b.build());
        } catch (SecurityException ignored) {
            // izin POST_NOTIFICATIONS belum diberikan
        }
    }

    /**
     * Setiap ketukan melanjutkan ke izin berikutnya yang belum diberikan:
     * notifikasi (Android 13+) -> alarm & pengingat (exact alarm) -> baterai tidak dibatasi.
     */
    @JavascriptInterface
    public void requestNotificationPermission() {
        activity.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 33 && !hasNotificationPermission()) {
                activity.requestPermissions(
                        new String[]{android.Manifest.permission.POST_NOTIFICATIONS},
                        MainActivity.REQ_POST_NOTIFICATIONS);
            } else if (!AlarmScheduler.canScheduleExact(activity)) {
                openExactAlarmSettings();
            } else {
                requestIgnoreBatteryOptimizations();
            }
        });
    }

    @JavascriptInterface
    public boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) {
            NotificationManager nm = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
            return nm == null || nm.areNotificationsEnabled();
        }
        return ContextCompat.checkSelfPermission(activity, android.Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    /** Layar "Alarm & pengingat" (Android 12+). */
    @JavascriptInterface
    public void openExactAlarmSettings() {
        activity.runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= 31) {
                    activity.startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.parse("package:" + activity.getPackageName())));
                } else {
                    activity.startActivity(new Intent(Settings.ACTION_SETTINGS));
                }
            } catch (Exception e) {
                try {
                    activity.startActivity(new Intent(Settings.ACTION_SETTINGS));
                } catch (Exception ignored) {
                }
            }
        });
    }

    @JavascriptInterface
    public void requestIgnoreBatteryOptimizations() {
        activity.runOnUiThread(() -> {
            PowerManager pm = (PowerManager) activity.getSystemService(Context.POWER_SERVICE);
            if (pm != null && pm.isIgnoringBatteryOptimizations(activity.getPackageName())) {
                return;
            }
            try {
                activity.startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:" + activity.getPackageName())));
            } catch (Exception e) {
                try {
                    activity.startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                } catch (Exception ignored) {
                }
            }
        });
    }

    /** Buka pengaturan aplikasi (untuk mengaktifkan notifikasi/alarm yang ditolak permanen). */
    @JavascriptInterface
    public void openAppSettings() {
        activity.runOnUiThread(() -> {
            try {
                activity.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + activity.getPackageName())));
            } catch (Exception ignored) {
            }
        });
    }

    /** Status izin + alarm berikutnya, dipakai label di menu Pengaturan. */
    @JavascriptInterface
    public String getStatus() {
        try {
            PowerManager pm = (PowerManager) activity.getSystemService(Context.POWER_SERVICE);
            KeyguardManager km = (KeyguardManager) activity.getSystemService(Context.KEYGUARD_SERVICE);
            return new JSONObject()
                    .put("notifications", hasNotificationPermission())
                    .put("exactAlarm", AlarmScheduler.canScheduleExact(activity))
                    .put("batteryUnrestricted",
                            pm != null && pm.isIgnoringBatteryOptimizations(activity.getPackageName()))
                    .put("locked", km != null && km.isKeyguardLocked())
                    .put("scheduled", AlarmScheduler.scheduledCount(activity))
                    .put("nextAlarm", AlarmScheduler.nextTriggerAt(activity))
                    .put("now", System.currentTimeMillis())
                    .put("sdk", Build.VERSION.SDK_INT)
                    .toString();
        } catch (Exception e) {
            return "{}";
        }
    }
}
