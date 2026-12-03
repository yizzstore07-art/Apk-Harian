package com.syarif.workspace;

import android.webkit.WebView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Plugin Capacitor {@code AkLocalServer}.
 *
 * <p>Menyalakan server LAN di HP Operator dan menyediakan klien HTTP/WebSocket
 * native untuk HP Scanner. Semua panggilan jaringan dilakukan di thread latar
 * (bukan thread UI) supaya aplikasi tidak membeku.
 *
 * <p>Dipanggil dari JavaScript: {@code Capacitor.Plugins.AkLocalServer}.
 */
@CapacitorPlugin(name = "AkLocalServer")
public class AkLocalServerPlugin extends Plugin {

    private static final int DEFAULT_PORT = 8787;
    private static AkServer server;
    private final Map<String, AkNet.Ws> clients = new ConcurrentHashMap<>();

    /** Dipanggil MainActivity saat aplikasi ditutup: lepaskan port & koneksi. */
    static void shutdownAll() {
        if (server != null) {
            server.stop();
            server = null;
        }
    }

    private WebView webView() {
        try {
            return getBridge() == null ? null : getBridge().getWebView();
        } catch (Exception e) {
            return null;
        }
    }

    private int portFrom(PluginCall call) {
        Integer port = call.getInt("port", DEFAULT_PORT);
        return port == null ? DEFAULT_PORT : port;
    }

    private JSObject statusObject() {
        JSObject ret = new JSObject();
        boolean running = server != null && server.isRunning();
        ret.put("running", running);
        ret.put("port", server == null ? DEFAULT_PORT : server.getPort());
        ret.put("clients", server == null ? 0 : server.clientCount());
        // Daftar IP dipisah koma: menghindari pemakaian JSONArray di API plugin.
        StringBuilder ips = new StringBuilder();
        for (String ip : AkServer.localAddresses()) {
            if (ips.length() > 0) ips.append(',');
            ips.append(ip);
        }
        ret.put("ips", ips.toString());
        // Versi berlabel: [{ip, iface, kind}] — dipakai panel untuk memilih alamat yang benar.
        ret.put("ipList", AkServer.addressList().toString());
        // Perangkat yang menghubungi server (JSON string, maksimal 8, 10 menit terakhir).
        ret.put("devices", server == null ? "[]" : server.recentPeers().toString());
        ret.put("logs", AkLog.recent());
        return ret;
    }

    @PluginMethod
    public void start(PluginCall call) {
        int port = portFrom(call);
        try {
            if (server != null && server.getPort() != port) {
                server.stop();
                server = null;
            }
            if (server == null) {
                server = new AkServer(getContext(), port);
                server.setListener((state, count) -> {
                    JSObject ev = new JSObject();
                    ev.put("running", "running".equals(state));
                    ev.put("clients", count);
                    ev.put("port", port);
                    dispatchEvent("serverState", ev);
                });
            }
            server.setWebView(webView());
            String error = server.start();
            JSObject ret = statusObject();
            ret.put("error", error == null ? "" : error);
            ret.put("running", server.isRunning());
            call.resolve(ret);
        } catch (Exception e) {
            AkLog.e("start server gagal: " + e.getMessage());
            call.reject("Gagal menyalakan server: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (server != null) server.stop();
        call.resolve(statusObject());
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(statusObject());
    }

    @PluginMethod
    public void logs(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("logs", AkLog.recent());
        call.resolve(ret);
    }

    /** Umumkan Room ID + nama workspace agar HP Scanner bisa menemukan server ini. */
    @PluginMethod
    public void announce(PluginCall call) {
        String room = call.getString("room", "");
        String name = call.getString("name", "");
        int port = server == null ? DEFAULT_PORT : server.getPort();
        AkDiscovery.setInfo(room, name, port);
        if (server != null && server.isRunning()) AkDiscovery.startResponder();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("room", room == null ? "" : room);
        ret.put("port", port);
        ret.put("portUdp", AkDiscovery.PORT);
        call.resolve(ret);
    }

    /** Cari server di LAN (dipakai HP Scanner agar tidak perlu mengetik IP). */
    @PluginMethod
    public void discover(PluginCall call) {
        Integer asked = call.getInt("timeout", 2000);
        final int timeout = asked == null ? 2000 : asked;
        new Thread(() -> {
            JSObject ret = new JSObject();
            String json = AkDiscovery.find(timeout);
            ret.put("servers", json == null ? "[]" : json);
            ret.put("count", 0);
            call.resolve(ret);
        }, "ak-discovery-find").start();
    }

    /** HTTP ke server (HP Operator sendiri atau HP Operator lain di LAN). */
    @PluginMethod
    public void request(final PluginCall call) {
        final String baseUrl = call.getString("baseUrl", "");
        final String method = call.getString("method", "GET");
        final String path = call.getString("path", "/api/status");
        final String token = call.getString("token", "");
        final String bodyJson = call.getString("bodyJson", "");
        final int timeout = call.getInt("timeout", 15000) == null ? 15000 : call.getInt("timeout", 15000);
        if (baseUrl == null || baseUrl.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("status", 0);
            ret.put("body", "");
            ret.put("error", "Alamat server belum diatur");
            call.resolve(ret);
            return;
        }
        new Thread(() -> {
            AkNet.Result res = AkNet.request(baseUrl, method, path, token, bodyJson, timeout);
            // Sekali coba ulang: soket LAN kadang gagal pada percobaan pertama
            // (mis. Wi-Fi baru bangun) lalu berhasil pada percobaan kedua.
            if (res != null && res.status == 0) {
                try { Thread.sleep(250); } catch (InterruptedException ignored) { }
                AkNet.Result again = AkNet.request(baseUrl, method, path, token, bodyJson, timeout);
                if (again != null && again.status != 0) res = again;
            }
            JSObject ret = new JSObject();
            ret.put("status", res.status);
            ret.put("body", res.body == null ? "" : res.body);
            ret.put("error", res.error == null ? "" : res.error);
            call.resolve(ret);
        }, "ak-http-client").start();
    }

    @PluginMethod
    public void wsOpen(final PluginCall call) {
        final String baseUrl = call.getString("baseUrl", "");
        final String token = call.getString("token", "");
        final String connId = call.getString("connId", "");
        if (baseUrl == null || baseUrl.isEmpty() || token == null || token.isEmpty() || connId == null || connId.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", "Parameter WebSocket kurang");
            call.resolve(ret);
            return;
        }
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                AkNet.Ws ws = AkNet.Ws.open(baseUrl, token, 8000);
                clients.put(connId, ws);
                ws.setListener(new AkNet.Ws.Listener() {
                    @Override
                    public void onMessage(String text) {
                        JSObject ev = new JSObject();
                        ev.put("connId", connId);
                        ev.put("data", text);
                        dispatchEvent("wsMessage", ev);
                    }

                    @Override
                    public void onClosed(String reason) {
                        clients.remove(connId);
                        JSObject ev = new JSObject();
                        ev.put("connId", connId);
                        ev.put("reason", reason == null ? "" : reason);
                        dispatchEvent("wsClosed", ev);
                    }
                });
                ret.put("ok", true);
                ret.put("error", "");
            } catch (Exception e) {
                AkLog.e("wsOpen gagal: " + e.getMessage());
                ret.put("ok", false);
                ret.put("error", e.getMessage() == null ? e.toString() : e.getMessage());
            }
            call.resolve(ret);
        }, "ak-ws-open").start();
    }

    @PluginMethod
    public void wsSend(PluginCall call) {
        String connId = call.getString("connId", "");
        String data = call.getString("data", "");
        AkNet.Ws ws = connId == null ? null : clients.get(connId);
        if (ws != null && data != null) ws.send(data);
        JSObject ret = new JSObject();
        ret.put("ok", ws != null);
        call.resolve(ret);
    }

    @PluginMethod
    public void wsClose(PluginCall call) {
        String connId = call.getString("connId", "");
        AkNet.Ws ws = connId == null ? null : clients.get(connId);
        if (ws != null) {
            clients.remove(connId);
            ws.close();
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    private void dispatchEvent(final String name, final JSObject data) {
        try {
            if (getBridge() == null) return;
            getBridge().executeOnMainThread(() -> {
                try {
                    notifyListeners(name, data);
                } catch (Exception ignored) {
                }
            });
        } catch (Exception ignored) {
        }
    }
}
