package com.syarif.workspace;

import android.util.Log;

import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Date;
import java.util.Locale;

/** Catatan ringkas server lokal (50 baris terakhir) untuk diagnosa di layar Pengaturan. */
final class AkLog {

    private static final String TAG = "AkServer";
    private static final ArrayDeque<String> LINES = new ArrayDeque<>();
    private static final SimpleDateFormat FMT = new SimpleDateFormat("HH:mm:ss", Locale.US);

    private AkLog() {
    }

    static void i(String msg) {
        Log.i(TAG, msg);
        push("i " + msg);
    }

    static void e(String msg) {
        Log.e(TAG, msg);
        push("! " + msg);
    }

    private static void push(String msg) {
        synchronized (LINES) {
            if (LINES.size() > 49) LINES.removeLast();
            LINES.addFirst(FMT.format(new Date()) + " " + msg);
        }
    }

    static String recent() {
        StringBuilder sb = new StringBuilder();
        synchronized (LINES) {
            for (String line : LINES) sb.append(line).append('\n');
        }
        return sb.toString();
    }
}
