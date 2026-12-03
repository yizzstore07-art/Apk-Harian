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
    static final int REQ_CAMERA_PERMISSION = 4003;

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
        // Plugin server lokal (HTTP + WebSocket + SQLite) untuk HP Operator.
        registerPlugin(AkLocalServerPlugin.class);
        super.onCreate(savedInstanceState);
        current = this;
        attachBridge();
        Notifications.ensureChannels(this);
        showAlarmControlIfNeeded(getIntent());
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
            // Basis data SQLite untuk inti server (shared/ak-core.js) lewat AKNativeStore.
            webView.addJavascriptInterface(new AkStoreBridge(this), "AKNativeStore");
        }
    }

    @Override
    public void onDestroy() {
        if (current == this) current = null;
        // WebView (tempat inti server berjalan) ikut dihancurkan, jadi port LAN ditutup
        // agar tidak menyisakan soket yang tidak bisa menjawab.
        try {
            AkLocalServerPlugin.shutdownAll();
        } catch (Exception e) {
            Log.e(TAG, "gagal menghentikan server lokal", e);
        }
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

    private void showAlarmOverlay() {
        try {
            android.widget.FrameLayout root = findViewById(android.R.id.content);
            if (root == null) return;
            View old = root.findViewWithTag(AlarmOverlay.TAG_VIEW);
            if (old != null) root.removeView(old);

            LinearLayout panel = AlarmOverlay.build(this, ringingTitle, ringingBody, ringingSound,
                    () -> {
                        AlarmService.stopAlarm(this);
                        hideAlarmOverlay();
                    },
                    () -> {
                        AlarmService.snoozeFromUi(this, ringingAlarmId, ringingTitle, ringingBody, ringingSound);
                        hideAlarmOverlay();
                    });
            root.addView(panel, AlarmOverlay.layoutParams(this));
        } catch (Exception e) {
            Log.e(TAG, "gagal menampilkan tombol matikan alarm", e);
        }
    }

    /**
     * Dipanggil AlarmService setiap kali alarm mulai berbunyi. Membuat tombol
     * "Matikan" SELALU tersedia di dalam aplikasi, walau notifikasi sistem diblokir
     * pengguna/OEM (penyebab keluhan "suara muncul tapi tidak ada tombol matikan").
     */
    static void onAlarmRinging(int id, String title, String body, String sound) {
        MainActivity a = current;
        if (a == null) return;
        a.ringingAlarmId = id;
        a.ringingTitle = (title == null || title.trim().isEmpty()) ? "Pengingat" : title;
        a.ringingBody = body == null ? "" : body;
        a.ringingSound = AlarmScheduler.normalizeSound(sound);
        a.runOnUiThread(a::showAlarmOverlay);
    }

    /** Dipanggil saat alarm berhenti (tombol, otomatis, atau dari app lain). */
    static void onAlarmStopped() {
        MainActivity a = current;
        if (a == null) return;
        a.runOnUiThread(a::hideAlarmOverlay);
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

    /** Kabari halaman bahwa izin kamera sudah dijawab pengguna. */
    static void tellCameraPermission(boolean granted) {
        MainActivity act = current;
        WebView wv = act == null || act.getBridge() == null ? null : act.getBridge().getWebView();
        if (wv == null) return;
        wv.post(() -> wv.evaluateJavascript(
                "window.akCameraPermission&&window.akCameraPermission(" + (granted ? "true" : "false") + ");", null));
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA_PERMISSION) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (!granted) toast("Izin kamera ditolak — aktifkan di Setelan → Aplikasi → AmanahKu → Izin");
            tellCameraPermission(granted);
            return;
        }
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
