package com.syarif.workspace;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;

/**
 * Penjadwal alarm native.
 *
 * <p>Sumber kebenaran jadwal adalah HTML (localStorage "syarif_workspace_v2"). HTML memanggil
 * {@code window.Android.syncAlarms(json)} setiap kali data berubah. Scheduler:
 * <ul>
 *   <li>membatalkan SEMUA jadwal lama (termasuk alarm tunda) sebelum memasang jadwal baru,</li>
 *   <li>memasang {@link AlarmManager#setExactAndAllowWhileIdle} untuk alarm kegiatan &amp; adzan,</li>
 *   <li>menyimpan jadwal di SharedPreferences agar {@link BootReceiver} bisa memasang ulang
 *       setelah reboot / perubahan jam / zona waktu.</li>
 * </ul>
 */
final class AlarmScheduler {

    static final String EXTRA_ID = "id";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_BODY = "body";
    static final String EXTRA_SOUND = "soundType";
    static final String EXTRA_AT = "at";

    static final String SOUND_ADZAN = "adzan";
    static final String SOUND_STANDARD = "standard";

    private static final String PREFS = "syarif_alarm_store_v2";
    private static final String K_SYNCED = "synced_schedules";
    private static final String K_SNOOZE = "snooze_schedules";
    private static final String K_REGISTERED = "registered_ids";
    private static final String ACTION_ALARM = "com.syarif.workspace.action.ALARM";
    private static final String SNOOZE_ID_BASE = "snooze_seq";

    /** API AlarmManager yang terakhir dipakai (dibaca unit test untuk memastikan exact alarm). */
    static volatile String lastScheduleApi = "";

    private AlarmScheduler() {
    }

    /**
     * SharedPreferences disimpan di device-protected storage agar jadwal tetap terbaca
     * oleh {@link BootReceiver} saat HP baru boot dan masih terkunci (LOCKED_BOOT_COMPLETED).
     */
    private static SharedPreferences prefs(Context c) {
        Context storage = c;
        if (Build.VERSION.SDK_INT >= 24) {
            try {
                storage = c.createDeviceProtectedStorageContext();
            } catch (Exception ignored) {
                storage = c;
            }
        }
        return storage.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static AlarmManager am(Context c) {
        return (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
    }

    /** True bila sistem mengizinkan exact alarm (Android 12+ butuh SCHEDULE_EXACT_ALARM). */
    static boolean canScheduleExact(Context c) {
        if (Build.VERSION.SDK_INT < 31) return true;
        AlarmManager m = am(c);
        return m != null && m.canScheduleExactAlarms();
    }

    private static Uri uriFor(int id) {
        return Uri.parse("syarif://alarm/" + id);
    }

    private static int pendingFlags(boolean noCreate) {
        int f = PendingIntent.FLAG_IMMUTABLE;
        return noCreate ? f | PendingIntent.FLAG_NO_CREATE : f | PendingIntent.FLAG_UPDATE_CURRENT;
    }

    private static Intent alarmIntent(Context c, int id) {
        return new Intent(c, AlarmReceiver.class)
                .setAction(ACTION_ALARM)
                .setData(uriFor(id))
                .putExtra(EXTRA_ID, id);
    }

    private static PendingIntent pendingFor(Context c, int id, String title, String body,
                                            long at, String sound, boolean noCreate) {
        Intent i = alarmIntent(c, id)
                .putExtra(EXTRA_TITLE, title)
                .putExtra(EXTRA_BODY, body)
                .putExtra(EXTRA_AT, at)
                .putExtra(EXTRA_SOUND, sound);
        return PendingIntent.getBroadcast(c, id, i, pendingFlags(noCreate));
    }

    // ---------------------------------------------------------------- sinkronisasi

    /**
     * Mengganti seluruh jadwal native dengan yang dikirim HTML.
     * Semua jadwal lama dibatalkan lebih dulu sehingga tidak pernah ada alarm ganda.
     *
     * @return jumlah jadwal (masa depan) yang berhasil dipasang, atau -1 bila JSON tidak valid.
     */
    static synchronized int replaceAll(Context c, JSONArray schedules) {
        if (schedules == null) return -1;
        // Hanya jadwal dari HTML yang dibatalkan; alarm "Tunda 5 menit" yang sedang berjalan
        // tetap dipertahankan supaya tidak hilang saat pengguna mengedit data lain.
        cancelSynced(c);
        JSONArray future = new JSONArray();
        long now = System.currentTimeMillis();
        for (int i = 0; i < schedules.length(); i++) {
            JSONObject o = schedules.optJSONObject(i);
            if (o == null) continue;
            long at = o.optLong("timestamp", o.optLong("at", 0L));
            if (at <= now) continue; // jadwal yang sudah lewat tidak dipasang
            JSONObject entry = new JSONObject();
            try {
                entry.put(EXTRA_ID, o.optInt("id", 1000 + i));
                entry.put(EXTRA_TITLE, o.optString("title", "Pengingat"));
                entry.put(EXTRA_BODY, o.optString("body", ""));
                entry.put(EXTRA_AT, at);
                entry.put(EXTRA_SOUND, normalizeSound(o.optString("soundType", SOUND_STANDARD)));
            } catch (Exception ignored) {
                continue;
            }
            future.put(entry);
        }
        prefs(c).edit().putString(K_SYNCED, future.toString()).apply();
        return scheduleStored(c);
    }

    static String normalizeSound(String sound) {
        return SOUND_ADZAN.equalsIgnoreCase(sound) ? SOUND_ADZAN : SOUND_STANDARD;
    }

    /** Membatalkan semua alarm hasil sinkronisasi HTML. */
    static synchronized void cancelSynced(Context c) {
        for (String s : registeredIds(c)) {
            try {
                cancelId(c, Integer.parseInt(s));
            } catch (NumberFormatException ignored) {
            }
        }
        prefs(c).edit().putStringSet(K_REGISTERED, new HashSet<String>()).apply();
    }

    /** Membatalkan seluruh jadwal milik aplikasi (alarm tersinkron maupun alarm tunda). */
    static synchronized void cancelAll(Context c) {
        cancelSynced(c);
        JSONArray snoozed = readArray(c, K_SNOOZE);
        for (int i = 0; i < snoozed.length(); i++) {
            JSONObject o = snoozed.optJSONObject(i);
            if (o != null) cancelId(c, o.optInt(EXTRA_ID, -1));
        }
        prefs(c).edit().putString(K_SNOOZE, "[]").apply();
    }

    private static void cancelId(Context c, int id) {
        PendingIntent pi = pendingFor(c, id, "", "", 0L, SOUND_STANDARD, true);
        if (pi != null) {
            AlarmManager m = am(c);
            if (m != null) m.cancel(pi);
            pi.cancel();
        }
        AlarmService.dismissNotification(c, id);
    }

    private static Set<String> registeredIds(Context c) {
        Set<String> raw = prefs(c).getStringSet(K_REGISTERED, null);
        return raw == null ? new HashSet<String>() : new HashSet<String>(raw);
    }

    private static void markRegistered(Context c, int id) {
        Set<String> ids = registeredIds(c);
        ids.add(String.valueOf(id));
        prefs(c).edit().putStringSet(K_REGISTERED, ids).apply();
    }

    /**
     * Memasang ulang semua jadwal tersimpan yang masih di masa depan.
     * Dipakai saat app dibuka, setelah izin exact alarm diberikan, dan oleh {@link BootReceiver}.
     */
    static synchronized int scheduleStored(Context c) {
        int scheduled = 0;
        long now = System.currentTimeMillis();
        JSONArray all = new JSONArray();
        JSONArray synced = readArray(c, K_SYNCED);
        JSONArray snoozed = readArray(c, K_SNOOZE);
        for (int i = 0; i < synced.length(); i++) all.put(synced.optJSONObject(i));
        for (int i = 0; i < snoozed.length(); i++) all.put(snoozed.optJSONObject(i));

        JSONArray stillSnoozed = new JSONArray();
        for (int i = 0; i < all.length(); i++) {
            JSONObject o = all.optJSONObject(i);
            if (o == null) continue;
            long at = o.optLong(EXTRA_AT, 0L);
            boolean isSnooze = o.optBoolean("snooze", false);
            if (at <= now) {
                // Jadwal yang sudah lewat dibuang; sisa PendingIntent alarm tunda ikut dicabut.
                if (isSnooze) cancelId(c, o.optInt(EXTRA_ID, -1));
                continue;
            }
            if (isSnooze) stillSnoozed.put(o);
            scheduleOne(c,
                    o.optInt(EXTRA_ID, 1000 + i),
                    o.optString(EXTRA_TITLE, "Pengingat"),
                    o.optString(EXTRA_BODY, ""),
                    at,
                    normalizeSound(o.optString(EXTRA_SOUND, SOUND_STANDARD)),
                    !isSnooze);
            scheduled++;
        }
        prefs(c).edit().putString(K_SNOOZE, stillSnoozed.toString()).apply();
        return scheduled;
    }

    private static JSONArray readArray(Context c, String key) {
        try {
            return new JSONArray(prefs(c).getString(key, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    /** Memasang satu alarm memakai setExactAndAllowWhileIdle (fallback bila izin exact belum ada). */
    static void scheduleOne(Context c, int id, String title, String body, long at, String sound) {
        scheduleOne(c, id, title, body, at, sound, true);
    }

    private static void scheduleOne(Context c, int id, String title, String body, long at,
                                    String sound, boolean trackAsSynced) {
        AlarmManager m = am(c);
        if (m == null) return;
        PendingIntent pi = pendingFor(c, id, title, body, at, normalizeSound(sound), false);
        if (trackAsSynced) markRegistered(c, id);
        try {
            if (canScheduleExact(c)) {
                m.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                lastScheduleApi = "setExactAndAllowWhileIdle";
            } else {
                // Izin exact alarm dicabut: tetap pasang, sistem boleh menggeser sedikit.
                m.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                lastScheduleApi = "setAndAllowWhileIdle";
            }
        } catch (SecurityException e) {
            m.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
    }

    /**
     * Tunda 5 menit dari notifikasi. Disimpan terpisah supaya tidak hilang saat HTML
     * melakukan sinkronisasi berikutnya.
     *
     * @return id alarm tunda yang baru.
     */
    static synchronized int snooze(Context c, int originalId, String title, String body,
                                   String sound, long delayMs) {
        SharedPreferences sp = prefs(c);
        int seq = sp.getInt(SNOOZE_ID_BASE, 0) + 1;
        sp.edit().putInt(SNOOZE_ID_BASE, seq).apply();
        int id = 800000 + (seq % 99000);
        long at = System.currentTimeMillis() + Math.max(1000L, delayMs);
        JSONObject o = new JSONObject();
        try {
            o.put(EXTRA_ID, id);
            o.put(EXTRA_TITLE, title);
            o.put(EXTRA_BODY, body);
            o.put(EXTRA_AT, at);
            o.put(EXTRA_SOUND, normalizeSound(sound));
            o.put("snooze", true);
            o.put("from", originalId);
        } catch (Exception ignored) {
        }
        JSONArray arr = readArray(c, K_SNOOZE);
        arr.put(o);
        sp.edit().putString(K_SNOOZE, arr.toString()).apply();
        scheduleOne(c, id, title, body, at, normalizeSound(sound));
        return id;
    }

    /** Waktu alarm terdekat (epoch ms) atau 0 bila tidak ada. */
    static long nextTriggerAt(Context c) {
        long now = System.currentTimeMillis();
        long next = 0;
        JSONArray all = new JSONArray();
        JSONArray a = readArray(c, K_SYNCED);
        JSONArray b = readArray(c, K_SNOOZE);
        for (int i = 0; i < a.length(); i++) all.put(a.optJSONObject(i));
        for (int i = 0; i < b.length(); i++) all.put(b.optJSONObject(i));
        for (int i = 0; i < all.length(); i++) {
            JSONObject o = all.optJSONObject(i);
            if (o == null) continue;
            long at = o.optLong(EXTRA_AT, 0L);
            if (at > now && (next == 0 || at < next)) next = at;
        }
        return next;
    }

    static int scheduledCount(Context c) {
        long now = System.currentTimeMillis();
        int n = 0;
        JSONArray all = new JSONArray();
        JSONArray a = readArray(c, K_SYNCED);
        JSONArray b = readArray(c, K_SNOOZE);
        for (int i = 0; i < a.length(); i++) all.put(a.optJSONObject(i));
        for (int i = 0; i < b.length(); i++) all.put(b.optJSONObject(i));
        for (int i = 0; i < all.length(); i++) {
            JSONObject o = all.optJSONObject(i);
            if (o != null && o.optLong(EXTRA_AT, 0L) > now) n++;
        }
        return n;
    }

    @SuppressWarnings("unused")
    private static String idsAsString(Set<String> ids) {
        StringBuilder sb = new StringBuilder();
        Iterator<String> it = ids.iterator();
        while (it.hasNext()) sb.append(it.next()).append(',');
        return sb.toString();
    }
}
