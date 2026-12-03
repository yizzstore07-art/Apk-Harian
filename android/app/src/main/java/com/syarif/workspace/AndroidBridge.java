package com.syarif.workspace;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

/**
 * Objek yang diekspos ke HTML sebagai {@code window.Android}.
 *
 * <p>Nama metode sengaja sama dengan yang sudah dipanggil HTML asli:
 * {@code syncAlarms(json)}, {@code showNotification(title, body)},
 * {@code requestNotificationPermission()}; ditambah helper izin/status yang dipakai
 * tombol pengaturan di app.
 */
public class AndroidBridge {

    private final Activity activity;

    /** WebView khusus cetak: harus terpasang di layout agar PrintManager bisa membacanya. */
    private android.webkit.WebView printView;

    public AndroidBridge(Activity activity) {
        this.activity = activity;
    }

    /** Penanda bahwa engine alarm native aktif (HTML memakai ini untuk melewati alarm JS). */
    @JavascriptInterface
    public boolean isNativeAlarmEngine() {
        return true;
    }

    /**
     * Menerima array {@code [{id,title,body,timestamp,soundType}]} dari HTML.
     * Seluruh jadwal lama dibatalkan lebih dulu, lalu jadwal baru dipasang sebagai
     * exact alarm native.
     *
     * @return jumlah jadwal yang dipasang, atau -1 bila JSON tidak valid.
     */
    @JavascriptInterface
    public int syncAlarms(String json) {
        try {
            org.json.JSONArray arr = new org.json.JSONArray(json == null ? "[]" : json);
            return AlarmScheduler.replaceAll(activity.getApplicationContext(), arr);
        } catch (Exception e) {
            return -1;
        }
    }

    /** Notifikasi langsung dari tombol tes ("test-" key) saat app terbuka. */
    @JavascriptInterface
    public void showNotification(String title, String body) {
        Context c = activity.getApplicationContext();
        Notifications.ensureChannels(c);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        int id = (int) (System.currentTimeMillis() % 100000);
        Intent open = new Intent(c, MainActivity.class)
                .putExtra(MainActivity.EXTRA_OPEN_TAB, "agenda")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        android.app.PendingIntent pi = android.app.PendingIntent.getActivity(c, id, open,
                android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, AlarmService.CHANNEL_ACTIVITY)
                .setSmallIcon(R.drawable.ic_stat_alarm)
                .setContentTitle(title == null ? "Pengingat" : title)
                .setContentText(body == null ? "" : body)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(pi)
                .setAutoCancel(true);
        try {
            nm.notify(id, b.build());
        } catch (SecurityException ignored) {
            // izin POST_NOTIFICATIONS belum diberikan
        }
    }

    /**
     * Setiap ketukan melanjutkan ke izin berikutnya yang belum diberikan:
     * notifikasi (Android 13+) -> alarm & pengingat (exact alarm) -> baterai tidak dibatasi.
     */
    @JavascriptInterface
    public void requestNotificationPermission() {
        activity.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 33 && !hasNotificationPermission()) {
                activity.requestPermissions(
                        new String[]{android.Manifest.permission.POST_NOTIFICATIONS},
                        MainActivity.REQ_POST_NOTIFICATIONS);
                activity.getPreferences(Context.MODE_PRIVATE).edit().putBoolean("notif_asked", true).apply();
                // Sudah pernah ditolak permanen -> dialog izin tidak akan muncul lagi,
                // jadi pengguna harus diarahkan ke pengaturan notifikasi.
                if (!activity.shouldShowRequestPermissionRationale(
                        android.Manifest.permission.POST_NOTIFICATIONS) && hasAskedBefore()) {
                    Notifications.openNotificationSettings(activity);
                }
            } else if (!AlarmScheduler.canScheduleExact(activity)) {
                openExactAlarmSettings();
            } else {
                requestIgnoreBatteryOptimizations();
            }
        });
    }

    private boolean hasAskedBefore() {
        return activity.getPreferences(Context.MODE_PRIVATE).getBoolean("notif_asked", false);
    }

    @JavascriptInterface
    public boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) {
            NotificationManager nm = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
            return nm == null || nm.areNotificationsEnabled();
        }
        return ContextCompat.checkSelfPermission(activity, android.Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    /** Layar "Alarm & pengingat" (Android 12+). */
    @JavascriptInterface
    public void openExactAlarmSettings() {
        activity.runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= 31) {
                    activity.startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.parse("package:" + activity.getPackageName())));
                } else {
                    activity.startActivity(new Intent(Settings.ACTION_SETTINGS));
                }
            } catch (Exception e) {
                try {
                    activity.startActivity(new Intent(Settings.ACTION_SETTINGS));
                } catch (Exception ignored) {
                }
            }
        });
    }

    @JavascriptInterface
    public void requestIgnoreBatteryOptimizations() {
        activity.runOnUiThread(() -> {
            PowerManager pm = (PowerManager) activity.getSystemService(Context.POWER_SERVICE);
            if (pm != null && pm.isIgnoringBatteryOptimizations(activity.getPackageName())) {
                return;
            }
            try {
                activity.startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:" + activity.getPackageName())));
            } catch (Exception e) {
                try {
                    activity.startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                } catch (Exception ignored) {
                }
            }
        });
    }

    /** Buka pengaturan aplikasi (untuk mengaktifkan notifikasi/alarm yang ditolak permanen). */
    @JavascriptInterface
    public void openAppSettings() {
        activity.runOnUiThread(() -> {
            try {
                activity.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + activity.getPackageName())));
            } catch (Exception ignored) {
            }
        });
    }

    /** Apakah alarm sedang berbunyi (dipakai tombol "Matikan Alarm" di banner web). */
    @JavascriptInterface
    public boolean isAlarmRinging() {
        return AlarmService.isRinging();
    }

    /** Menghentikan alarm yang sedang berbunyi dari sisi aplikasi. */
    @JavascriptInterface
    public void stopAlarm() {
        AlarmService.stopAlarm(activity.getApplicationContext());
        MainActivity act = MainActivity.current;
        if (act != null) act.runOnUiThread(act::hideAlarmOverlay);
    }

    /** Status izin kamera: "granted" atau "prompt" (belum/tidak diizinkan). */
    @JavascriptInterface
    public String cameraState() {
        if (Build.VERSION.SDK_INT < 23) return "granted";
        int st = activity.checkSelfPermission(Manifest.permission.CAMERA);
        return st == PackageManager.PERMISSION_GRANTED ? "granted" : "prompt";
    }

    /**
     * Minta izin kamera saat pengguna menekan "Nyalakan Kamera" (bukan saat aplikasi
     * dibuka). Hasilnya dikirim balik ke JS lewat {@code window.akCameraPermission(granted)}.
     */
    @JavascriptInterface
    public void requestCameraPermission() {
        activity.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 23
                    && activity.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                activity.requestPermissions(new String[] { Manifest.permission.CAMERA },
                        MainActivity.REQ_CAMERA_PERMISSION);
            } else {
                MainActivity.tellCameraPermission(true);
            }
        });
    }

    /** Membuka pengaturan notifikasi aplikasi ini (bila notifikasi diblokir). */
    @JavascriptInterface
    public void openNotificationSettings() {
        activity.runOnUiThread(() -> Notifications.openNotificationSettings(activity));
    }

    /**
     * Ekspor laporan (PKL) menjadi PDF lewat dialog cetak Android: pengguna memilih
     * "Simpan sebagai PDF" lalu berkas tersimpan di folder Unduhan.
     *
     * <p>Dokumen cetak dirender di WebView tersembunyi (lepas dari tampilan app) lalu
     * diserahkan ke PrintManager, sehingga hasilnya rapi A4 dan sepenuhnya offline.
     *
     * @param html     dokumen HTML lengkap (sudah termasuk CSS)
     * @param fileName nama berkas tanpa ekstensi
     * @return nama berkas bila dialog dibuka, atau "ERROR"
     */
    @JavascriptInterface
    public String exportPdf(String html, String fileName) {
        try {
            final String name = safeFileName(fileName);
            final String doc = html == null ? "<html><body></body></html>" : html;
            activity.runOnUiThread(() -> {
                try {
                    WebView printer = ensurePrintView();
                    if (printer == null) return;
                    printer.setWebViewClient(new WebViewClient() {
                        @Override
                        public void onPageFinished(WebView view, String url) {
                            try {
                                printDocument(view, name);
                            } catch (Exception ignored) {
                            }
                        }
                    });
                    printer.loadDataWithBaseURL(null, doc, "text/html", "UTF-8", null);
                } catch (Exception ignored) {
                }
            });
            return name;
        } catch (Exception e) {
            return "ERROR";
        }
    }

    /**
     * WebView cetak yang terpasang (tak terlihat) di layout activity. Beberapa perangkat
     * menolak {@code createPrintDocumentAdapter()} bila WebView tidak terpasang, jadi
     * view ini ditambahkan ke root layout dan dipakai ulang untuk ekspor berikutnya.
     */
    private WebView ensurePrintView() {
        try {
            android.view.ViewGroup root = activity.findViewById(android.R.id.content);
            if (root == null) return null;
            if (printView == null) {
                printView = new WebView(activity);
                printView.getSettings().setJavaScriptEnabled(false);
                printView.setBackgroundColor(0x00000000);
                printView.setAlpha(0f);
                printView.setVisibility(android.view.View.INVISIBLE);
                android.view.ViewGroup.LayoutParams lp = new android.view.ViewGroup.LayoutParams(
                        android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                        android.view.ViewGroup.LayoutParams.MATCH_PARENT);
                root.addView(printView, lp);
            }
            return printView;
        } catch (Exception e) {
            return null;
        }
    }

    private void printDocument(WebView view, String name) {
        PrintManager pm = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
        if (pm == null) return;
        String jobName = name + ".pdf";
        PrintDocumentAdapter adapter = Build.VERSION.SDK_INT >= 21
                ? view.createPrintDocumentAdapter(jobName)
                : view.createPrintDocumentAdapter();
        PrintAttributes attrs = new PrintAttributes.Builder()
                .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
                .build();
        pm.print(jobName, adapter, attrs);
    }

    /**
     * Simpan cadangan data (JSON) ke folder Unduhan lewat MediaStore, sehingga berkasnya
     * tetap ada walau aplikasi di-uninstall lalu dipasang ulang.
     *
     * @return nama berkas bila berhasil, atau "ERROR".
     */
    @JavascriptInterface
    public String saveDataFile(String json, String fileName) {
        String name = safeFileName(fileName);
        if (!name.toLowerCase().endsWith(".json")) name += ".json";
        byte[] bytes = (json == null ? "{}" : json).getBytes(java.nio.charset.StandardCharsets.UTF_8);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                android.content.ContentValues cv = new android.content.ContentValues();
                cv.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, name);
                cv.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, "application/json");
                cv.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH,
                        android.os.Environment.DIRECTORY_DOWNLOADS);
                android.net.Uri uri = activity.getContentResolver()
                        .insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri != null) {
                    java.io.OutputStream out = activity.getContentResolver().openOutputStream(uri);
                    if (out != null) {
                        out.write(bytes);
                        out.close();
                        return name;
                    }
                }
            } else {
                java.io.File dir = android.os.Environment
                        .getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS);
                writeFile(dir.getAbsolutePath(), name, bytes);
                return name;
            }
        } catch (Exception ignored) {
            // jatuh ke penyimpanan aplikasi di bawah
        }
        // Cadangan: folder Unduhan milik app (tidak butuh izin, tetap terlihat di Files).
        try {
            java.io.File dir = activity.getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS);
            String path = dir != null ? dir.getAbsolutePath()
                    : new java.io.File(activity.getFilesDir(), "cadangan").getAbsolutePath();
            writeFile(path, name, bytes);
            return name;
        } catch (Exception e) {
            return "ERROR";
        }
    }

    /** Tulis berkas (membuat folder bila perlu). */
    static java.io.File writeFile(String dirPath, String name, byte[] bytes) throws java.io.IOException {
        if (dirPath == null || dirPath.trim().isEmpty()) {
            throw new java.io.IOException("folder tidak tersedia");
        }
        java.io.File dir = new java.io.File(dirPath);
        if (!dir.exists() && !dir.mkdirs() && !dir.isDirectory()) {
            throw new java.io.IOException("folder tidak bisa dibuat: " + dirPath);
        }
        java.io.File target = new java.io.File(dir, name);
        java.io.FileOutputStream out = new java.io.FileOutputStream(target);
        try {
            out.write(bytes);
        } finally {
            out.close();
        }
        return target;
    }

    /** Pilih berkas cadangan .json dari penyimpanan HP. Hasil dikirim ke HTML lewat callback. */
    @JavascriptInterface
    public void loadDataFile() {
        activity.runOnUiThread(() -> {
            try {
                android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(android.content.Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(android.content.Intent.EXTRA_MIME_TYPES,
                        new String[]{"application/json", "text/plain", "application/octet-stream"});
                activity.startActivityForResult(intent, MainActivity.REQ_OPEN_BACKUP);
            } catch (Exception e) {
                sendBackupResult("CANCEL");
            }
        });
    }

    /** Kirim isi berkas cadangan (atau "CANCEL") ke fungsi JS applyRestoredJson(). */
    static void sendBackupResult(String payload) {
        MainActivity act = MainActivity.current;
        if (act == null) return;
        try {
            String jsonPayload = org.json.JSONObject.quote(payload == null ? "CANCEL" : payload);
            act.getBridge().getWebView().post(() -> act.getBridge().getWebView().evaluateJavascript(
                    "(function(){try{var d=" + jsonPayload + ";"
                            + "if(d!=='CANCEL'){applyRestoredJson(d);}}catch(e){}})();", null));
        } catch (Exception ignored) {
        }
    }

    /** Salin teks (dipakai tombol "Salin" / bagikan cepat tanpa internet). */
    @JavascriptInterface
    public void copyText(String text) {
        try {
            ClipboardManager cm = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null) return;
            cm.setPrimaryClip(ClipData.newPlainText("AmanahKu", text == null ? "" : text));
        } catch (Exception ignored) {
        }
    }

    /** Nama berkas aman: tanpa karakter terlarang / path. */
    static String safeFileName(String raw) {
        String base = raw == null ? "" : raw.trim();
        if (base.isEmpty()) base = "Laporan";
        base = base.replaceAll("[\\\\/:*?\"<>|]", "-").replaceAll("\\s+", "-");
        if (base.length() > 80) base = base.substring(0, 80);
        return base;
    }

    /** Membuka alamat (mis. http://192.168.1.5:8787) di browser bawaan HP. */
    @JavascriptInterface
    public boolean openUrl(String url) {
        try {
            String target = url == null ? "" : url.trim();
            if (!(target.startsWith("http://") || target.startsWith("https://"))) return false;
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(target));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Menyelaraskan bilah status & bilah navigasi Android dengan tema aplikasi.
     * Dipanggil dari HTML setiap tema berubah (Light/Dark/System), termasuk saat
     * Android sendiri berpindah mode malam pada pilihan "Sistem".
     *
     * @param dark true = tema gelap (ikon terang), false = tema terang (ikon gelap).
     */
    @JavascriptInterface
    public void setStatusBarTheme(final boolean dark) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    android.view.Window window = activity.getWindow();
                    int bg = dark ? android.graphics.Color.parseColor("#0F1714") : android.graphics.Color.WHITE;
                    window.setStatusBarColor(bg);
                    window.setNavigationBarColor(bg);
                    android.view.View decor = window.getDecorView();
                    int flags = decor.getSystemUiVisibility();
                    if (dark) {
                        flags &= ~android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                        if (Build.VERSION.SDK_INT >= 26) flags &= ~android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    } else {
                        flags |= android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                        if (Build.VERSION.SDK_INT >= 26) flags |= android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                    decor.setSystemUiVisibility(flags);
                } catch (Exception ignored) {
                }
            }
        });
    }

    /** Status izin + alarm berikutnya, dipakai label di menu Pengaturan. */
    @JavascriptInterface
    public String getStatus() {
        try {
            PowerManager pm = (PowerManager) activity.getSystemService(Context.POWER_SERVICE);
            KeyguardManager km = (KeyguardManager) activity.getSystemService(Context.KEYGUARD_SERVICE);
            return new JSONObject()
                    .put("notifications", hasNotificationPermission())
                    .put("exactAlarm", AlarmScheduler.canScheduleExact(activity))
                    .put("batteryUnrestricted",
                            pm != null && pm.isIgnoringBatteryOptimizations(activity.getPackageName()))
                    .put("locked", km != null && km.isKeyguardLocked())
                    .put("scheduled", AlarmScheduler.scheduledCount(activity))
                    .put("nextAlarm", AlarmScheduler.nextTriggerAt(activity))
                    .put("now", System.currentTimeMillis())
                    .put("sdk", Build.VERSION.SDK_INT)
                    .put("channelBlocked", Notifications.isChannelBlocked(activity))
                    .put("ringing", AlarmService.isRinging())
                    .toString();
        } catch (Exception e) {
            return "{}";
        }
    }
}
