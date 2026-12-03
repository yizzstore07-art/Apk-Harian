package com.syarif.workspace;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.webkit.WebView;
import android.widget.LinearLayout;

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

    /** Id alarm yang sedang berbunyi (dibuka dari notifikasi alarm) — 0 bila tidak ada. */
    private int ringingAlarmId = 0;
    private String ringingTitle = "";
    private String ringingBody = "";
    private String ringingSound = AlarmScheduler.SOUND_STANDARD;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        current = this;
        attachBridge();
        Notifications.ensureChannels(this);
        showAlarmControlIfNeeded(getIntent());
        watchRingingAlarm();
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
    protected void onResume() {
        super.onResume();
        watchRingingAlarm();
    }

    @Override
    protected void onPause() {
        if (overlayHandler != null) overlayHandler.removeCallbacksAndMessages(null);
        super.onPause();
    }

    @Override
    public void onDestroy() {
        if (overlayHandler != null) overlayHandler.removeCallbacksAndMessages(null);
        if (current == this) current = null;
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        openTargetFrom(intent);
        showAlarmControlIfNeeded(intent);
    }

    /**
     * Menampilkan lapisan "Matikan alarm" di atas WebView setiap kali app dibuka dari
     * notifikasi alarm. Pengguna selalu punya tombol Matikan yang jelas — walau
     * notifikasi sistem disembunyikan OEM atau tab yang terbuka bukan tab alarm.
     */
    private void showAlarmControlIfNeeded(Intent intent) {
        if (intent == null) return;
        int id = intent.getIntExtra(AlarmScheduler.EXTRA_ID, 0);
        if (id == 0) return;
        ringingAlarmId = id;
        String t = intent.getStringExtra(AlarmScheduler.EXTRA_TITLE);
        String b = intent.getStringExtra(AlarmScheduler.EXTRA_BODY);
        ringingTitle = (t == null || t.trim().isEmpty()) ? "Pengingat" : t;
        ringingBody = b == null ? "" : b;
        ringingSound = AlarmScheduler.normalizeSound(intent.getStringExtra(AlarmScheduler.EXTRA_SOUND));
        runOnUiThread(this::showAlarmOverlay);
    }

    private android.os.Handler overlayHandler;

    /**
     * Saat app dibuka TANPA lewat notifikasi (mis. pengguna membuka app saat azan
     * sedang berbunyi), panel "Matikan" tetap dipasang selama alarm berbunyi.
     * Sebelumnya panel hanya muncul bila app dibuka dari notifikasi.
     */
    private void watchRingingAlarm() {
        if (overlayHandler == null) overlayHandler = new android.os.Handler(android.os.Looper.getMainLooper());
        overlayHandler.removeCallbacksAndMessages(null);
        overlayHandler.post(new Runnable() {
            @Override
            public void run() {
                try {
                    boolean ringing = AlarmService.isRinging();
                    boolean shown = findViewById(android.R.id.content) != null
                            && ((android.view.ViewGroup) findViewById(android.R.id.content))
                            .findViewWithTag(AlarmOverlay.TAG_VIEW) != null;
                    if (ringing && !shown) {
                        ringingAlarmId = ringingAlarmId == 0 ? 7100 : ringingAlarmId;
                        ringingTitle = ringingTitle.isEmpty() ? "Waktu sholat / pengingat" : ringingTitle;
                        showAlarmOverlay();
                    } else if (!ringing && shown) {
                        hideAlarmOverlay();
                    }
                } catch (Exception ignored) {
                }
                if (overlayHandler != null) overlayHandler.postDelayed(this, 1500);
            }
        });
    }

    private void showAlarmOverlay() {
        try {
            android.widget.FrameLayout root = findViewById(android.R.id.content);
            if (root == null) return;
            View old = root.findViewWithTag(AlarmOverlay.TAG_VIEW);
            if (old != null) root.removeView(old);

            boolean sounding = AlarmService.isRinging();
            LinearLayout panel = AlarmOverlay.build(this, ringingTitle, ringingBody, ringingSound,
                    () -> {
                        AlarmService.stopAlarm(this);
                        hideAlarmOverlay();
                    },
                    () -> {
                        AlarmService.snoozeFromUi(this, ringingAlarmId, ringingTitle, ringingBody, ringingSound);
                        hideAlarmOverlay();
                    }, sounding);
            root.addView(panel, AlarmOverlay.layoutParams(this));
        } catch (Exception e) {
            Log.e(TAG, "gagal menampilkan tombol matikan alarm", e);
        }
    }

    void hideAlarmOverlay() {
        ringingAlarmId = 0;
        try {
            android.widget.FrameLayout root = findViewById(android.R.id.content);
            if (root == null) return;
            View v = root.findViewWithTag(AlarmOverlay.TAG_VIEW);
            if (v != null) root.removeView(v);
        } catch (Exception ignored) {
        }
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
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (!granted) {
                // Ditolak: tanpa izin ini notifikasi alarm tidak akan pernah muncul.
                // Buka pengaturan notifikasi app agar pengguna bisa mengaktifkannya.
                toast("Notifikasi diblokir — aktifkan di pengaturan supaya alarm muncul");
                Notifications.openNotificationSettings(this);
            }
            // Lanjutkan alur izin: setelah notifikasi, tawarkan exact alarm & baterai.
            WebView webView = getBridge() == null ? null : getBridge().getWebView();
            if (webView != null) {
                webView.postDelayed(() -> webView.evaluateJavascript(
                        "(function(){try{if(window.Android&&window.Android.openExactAlarmSettings){window.Android.openExactAlarmSettings();}}catch(e){}})();",
                        null), 400);
            }
        }
    }

    private void toast(String msg) {
        try {
            android.widget.Toast.makeText(this, msg, android.widget.Toast.LENGTH_LONG).show();
        } catch (Exception ignored) {
        }
    }
}
