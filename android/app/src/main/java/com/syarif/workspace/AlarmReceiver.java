package com.syarif.workspace;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * Diterima saat AlarmManager membunyikan alarm (kegiatan / adzan / tunda).
 * Receiver ini hanya menyalakan {@link AlarmService} sebagai foreground service
 * (diizinkan sistem karena berasal dari exact alarm yang diminta pengguna).
 */
public class AlarmReceiver extends BroadcastReceiver {
    private static final String TAG = "AlarmReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        try {
            AlarmService.start(context, intent);
        } catch (Exception e) {
            Log.e(TAG, "gagal menyalakan AlarmService", e);
            AlarmService.postFallbackNotification(context, intent);
        }
    }
}
