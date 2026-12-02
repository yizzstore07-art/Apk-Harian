package com.syarif.workspace;

import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

/**
 * Activity utama: menjalankan WebView Capacitor (HTML asli) dan memasang jembatan
 * {@code window.Android} ({@link AndroidBridge}) untuk alarm native.
 */
public class MainActivity extends BridgeActivity {

    static final String EXTRA_OPEN_TAB = "open_tab";
    static final int REQ_POST_NOTIFICATIONS = 4001;
    static final int REQ_OPEN_BACKUP = 4002;

    /** Instance aktif, dipakai jembatan untuk mengirim hasil pemilihan berkas cadangan. */
    static MainActivity current;

    private static final String TAG = "MainActivity";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        current = this;
        attachBridge();
        Notifications.ensureChannels(this);
        // Jadwal dipasang ulang setiap app dibuka: menutup celah bila izin exact alarm baru diberikan,
        // jadwal hilang karena HP dimatikan paksa, atau aplikasi baru di-update.
        new Thread(() -> {
            try {
                AlarmScheduler.scheduleStored(getApplicationContext());
            } catch (Exception e) {
                Log.e(TAG, "gagal memasang ulang jadwal", e);
            }
        }).start();
        openTargetFrom(getIntent());
    }

    private void attachBridge() {
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView != null) {
            webView.addJavascriptInterface(new AndroidBridge(this), "Android");
        }
    }

    @Override
    protected void onDestroy() {
        if (current == this) current = null;
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        openTargetFrom(intent);
    }

    /** Klik notifikasi membuka tab terkait lewat fungsi switchTab() milik HTML. */
    private void openTargetFrom(Intent intent) {
        if (intent == null) return;
        final String tab = intent.getStringExtra(EXTRA_OPEN_TAB);
        if (tab == null) return;
        intent.removeExtra(EXTRA_OPEN_TAB);
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView == null) return;
        webView.postDelayed(() -> webView.evaluateJavascript(
                "(function(){try{switchTab('" + tab.replace("'", "") + "');}catch(e){}})();", null), 900);
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_OPEN_BACKUP) return;
        if (resultCode != RESULT_OK || data == null || data.getData() == null
                || getBridge() == null || getBridge().getWebView() == null) {
            AndroidBridge.sendBackupResult("CANCEL");
            return;
        }
        try (java.io.InputStream in = getContentResolver().openInputStream(data.getData())) {
            if (in == null) {
                AndroidBridge.sendBackupResult("CANCEL");
                return;
            }
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            AndroidBridge.sendBackupResult(bos.toString("UTF-8"));
        } catch (Exception e) {
            AndroidBridge.sendBackupResult("CANCEL");
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_POST_NOTIFICATIONS) {
            // Lanjutkan alur izin: setelah notifikasi, tawarkan exact alarm & baterai.
            WebView webView = getBridge() == null ? null : getBridge().getWebView();
            if (webView != null) {
                webView.postDelayed(() -> webView.evaluateJavascript(
                        "(function(){try{if(window.Android&&window.Android.openExactAlarmSettings){window.Android.openExactAlarmSettings();}}catch(e){}})();",
                        null), 400);
            }
        }
    }
}
