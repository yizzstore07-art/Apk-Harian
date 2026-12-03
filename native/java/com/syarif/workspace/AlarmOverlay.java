package com.syarif.workspace;

import android.content.Context;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Lapisan "Matikan alarm" yang tampil di atas WebView saat aplikasi dibuka dari
 * notifikasi alarm.
 *
 * <p>Dipisah dari {@link MainActivity} supaya bisa diuji di JVM (Robolectric) tanpa
 * memuat Capacitor Bridge: yang diuji adalah tampilan & aksi tombolnya, bukan WebView.
 */
final class AlarmOverlay {

    static final String TAG_VIEW = "alarm-overlay";

    private AlarmOverlay() {
    }

    /**
     * Membuat panel alarm.
     *
     * @param soundType "adzan" atau "standard" (menentukan label kecil di atas judul)
     * @param onStop    aksi tombol "Matikan"
     * @param onSnooze  aksi tombol "Tunda 5 menit"
     */
    static LinearLayout build(Context ctx, String title, String body, String soundType,
                              Runnable onStop, Runnable onSnooze) {
        return build(ctx, title, body, soundType, onStop, onSnooze, true);
    }

    /**
     * @param sounding true saat suara masih berbunyi (tampil tombol Tunda + Matikan),
     *                 false bila hanya menyisakan kontrol "Matikan" setelah audio selesai.
     */
    static LinearLayout build(Context ctx, String title, String body, String soundType,
                              Runnable onStop, Runnable onSnooze, boolean sounding) {
        float d = ctx.getResources().getDisplayMetrics().density;
        boolean adzan = AlarmScheduler.SOUND_ADZAN.equals(AlarmScheduler.normalizeSound(soundType));

        LinearLayout box = new LinearLayout(ctx);
        box.setTag(TAG_VIEW);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding((int) (18 * d), (int) (18 * d), (int) (18 * d), (int) (16 * d));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0xFF111113);
        bg.setCornerRadius(22 * d);
        box.setBackground(bg);
        box.setElevation(18 * d);

        TextView tag = new TextView(ctx);
        tag.setText(!sounding ? "ALARM SELESAI — MATIKAN?"
                : adzan ? "WAKTU SHOLAT TIBA" : "PENGINGAT");
        tag.setTextColor(0xFFF5C451);
        tag.setTextSize(11);
        tag.setTypeface(null, android.graphics.Typeface.BOLD);
        box.addView(tag);

        TextView titleView = new TextView(ctx);
        titleView.setText(title == null || title.trim().isEmpty() ? "Pengingat" : title);
        titleView.setTextColor(0xFFFFFFFF);
        titleView.setTextSize(17);
        titleView.setTypeface(null, android.graphics.Typeface.BOLD);
        titleView.setPadding(0, (int) (4 * d), 0, 0);
        box.addView(titleView);

        if (body != null && !body.isEmpty()) {
            TextView bodyView = new TextView(ctx);
            bodyView.setText(body);
            bodyView.setTextColor(0xFFD4D4D8);
            bodyView.setTextSize(12);
            box.addView(bodyView);
        }

        LinearLayout row = new LinearLayout(ctx);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setPadding(0, (int) (14 * d), 0, 0);

        Button stop = new Button(ctx);
        stop.setTag("alarm-stop");
        stop.setText("Matikan");
        stop.setAllCaps(false);
        stop.setTextSize(14);
        stop.setOnClickListener(v -> {
            if (onStop != null) onStop.run();
        });
        LinearLayout.LayoutParams lp1 = new LinearLayout.LayoutParams(
                sounding ? 0 : LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT, sounding ? 1f : 0f);
        if (sounding) lp1.setMargins(0, 0, (int) (8 * d), 0);
        row.addView(stop, lp1);

        if (!sounding) {
            // Suara sudah selesai: cukup satu tombol besar "Matikan".
            box.addView(row);
            return box;
        }

        Button snooze = new Button(ctx);
        snooze.setTag("alarm-snooze");
        snooze.setText("Tunda 5 menit");
        snooze.setAllCaps(false);
        snooze.setTextSize(14);
        snooze.setOnClickListener(v -> {
            if (onSnooze != null) onSnooze.run();
        });
        row.addView(snooze, new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        box.addView(row);
        return box;
    }

    /** Tata letak panel di bagian atas layar (di bawah status bar). */
    static android.widget.FrameLayout.LayoutParams layoutParams(Context ctx) {
        float d = ctx.getResources().getDisplayMetrics().density;
        android.widget.FrameLayout.LayoutParams params = new android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                android.widget.FrameLayout.LayoutParams.WRAP_CONTENT);
        params.gravity = Gravity.TOP;
        params.setMargins((int) (12 * d), (int) (54 * d), (int) (12 * d), 0);
        return params;
    }

    /** Tombol Matikan di dalam panel (dipakai unit test & pengaturan). */
    static View findStopButton(LinearLayout panel) {
        return panel == null ? null : panel.findViewWithTag("alarm-stop");
    }
}
