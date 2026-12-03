package com.syarif.workspace;

import android.os.Build;
import android.webkit.WebView;

import org.json.JSONObject;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Menjalankan inti server (shared/ak-core.js) yang hidup di WebView.
 *
 * <p>Server native menerima koneksi HTTP/WebSocket sungguhan lewat
 * {@link AkServer}, lalu menyerahkan isi permintaan ke fungsi JavaScript
 * {@code window.AKServerHost.handle(json)} di thread UI. Hasilnya dikembalikan
 * sinkron (CountDownLatch), termasuk daftar pesan realtime untuk koneksi lain.
 *
 * <p>Pola ini dipakai karena JavaScript TIDAK bisa membuka port jaringan sendiri
 * di Android; socket tetap milik kode native.
 */
final class AkCoreHost {

    private AkCoreHost() {
    }

    static JSONObject error(String message) {
        JSONObject out = new JSONObject();
        try {
            out.put("status", 503);
            JSONObject json = new JSONObject();
            json.put("error", "server_belum_siap");
            json.put("message", message);
            out.put("json", json);
            out.put("out", new org.json.JSONArray());
        } catch (Exception ignored) {
        }
        return out;
    }

    static JSONObject dispatch(WebView webView, JSONObject payload, long timeoutMs) {
        if (webView == null) return error("WebView belum siap");
        final CountDownLatch latch = new CountDownLatch(1);
        final String[] result = new String[1];
        final String script = "(function(){try{if(!window.AKServerHost){return {status:503,json:{error:'host_missing',message:'AKServerHost belum dimuat'},out:[]};}" +
                "return window.AKServerHost.handle(" + JSONObject.quote(payload.toString()) + ");}catch(e){" +
                "return {status:500,json:{error:'js_error',message:String(e&&e.message||e)},out:[]};}})()";
        try {
            webView.post(() -> {
                try {
                    webView.evaluateJavascript(script, value -> {
                        result[0] = value;
                        latch.countDown();
                    });
                } catch (Exception e) {
                    AkLog.e("evaluateJavascript gagal: " + e.getMessage());
                    latch.countDown();
                }
            });
        } catch (Exception e) {
            return error("gagal mengirim ke WebView: " + e.getMessage());
        }
        try {
            if (!latch.await(timeoutMs, TimeUnit.MILLISECONDS)) {
                AkLog.e("inti server tidak menjawab dalam " + timeoutMs + " ms");
                return error("inti server tidak menjawab (timeout)");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return error("terputus");
        }
        String raw = result[0];
        if (raw == null || raw.equals("null") || raw.isEmpty()) return error("tidak ada jawaban dari inti server");
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            AkLog.e("jawaban inti server bukan JSON: " + raw);
            return error("jawaban inti server tidak sah");
        }
    }

    static String userAgentSuffix() {
        return "AmanahKu/" + (Build.VERSION.SDK_INT);
    }
}
