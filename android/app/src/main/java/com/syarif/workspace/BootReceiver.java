package com.syarif.workspace;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * Memasang ulang seluruh jadwal alarm setelah:
 * <ul>
 *   <li>HP reboot ({@code BOOT_COMPLETED} / {@code LOCKED_BOOT_COMPLETED}),</li>
 *   <li>aplikasi di-update ({@code MY_PACKAGE_REPLACED}),</li>
 *   <li>jam diubah manual ({@code TIME_SET}),</li>
 *   <li>zona waktu berubah ({@code TIMEZONE_CHANGED}).</li>
 * </ul>
 * AlarmManager tidak menyimpan alarm setelah reboot, jadi jadwal dibaca dari
 * SharedPreferences lalu dipasang lagi oleh {@link AlarmScheduler#scheduleStored(Context)}.
 */
public class BootReceiver extends BroadcastReceiver {
    private static final String TAG = "BootReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        Log.i(TAG, "reschedule karena: " + action);
        final PendingResult pending = goAsync();
        final Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                int n = AlarmScheduler.scheduleStored(app);
                Log.i(TAG, n + " alarm dipasang ulang setelah " + action);
            } catch (Exception e) {
                Log.e(TAG, "gagal memasang ulang alarm", e);
            } finally {
                pending.finish();
            }
        }).start();
    }
}
