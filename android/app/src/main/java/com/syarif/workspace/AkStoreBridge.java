package com.syarif.workspace;

import android.content.Context;
import android.webkit.JavascriptInterface;

/**
 * Jembatan basis data untuk inti server di WebView (window.AKNativeStore).
 *
 * <p>Dipanggil secara sinkron oleh shared/ak-core.js lewat shared/ak-host.js:
 * {@code AKNativeStore.query('{"sql":"SELECT ...","params":[...]}')}.
 * Implementasinya SQLite Android biasa — bukan tiruan.
 */
public class AkStoreBridge {

    private final Context context;

    public AkStoreBridge(Context context) {
        this.context = context.getApplicationContext();
    }

    @JavascriptInterface
    public String query(String json) {
        return AkDb.get(context).query(json);
    }

    @JavascriptInterface
    public String execute(String json) {
        return AkDb.get(context).execute(json);
    }

    @JavascriptInterface
    public void exec(String sql) {
        AkDb.get(context).exec(sql);
    }

    @JavascriptInterface
    public void log(String msg) {
        AkLog.i(msg);
    }

    @JavascriptInterface
    public String recentLogs() {
        return AkLog.recent();
    }
}
