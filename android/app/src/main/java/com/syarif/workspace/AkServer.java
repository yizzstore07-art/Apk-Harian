package com.syarif.workspace;

import android.content.Context;
import android.os.PowerManager;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Server LAN sungguhan di dalam HP Operator.
 *
 * <p>Membuka {@link ServerSocket} di 0.0.0.0:port, menerima HTTP dan WebSocket dari
 * HP Scanner di Wi-Fi/hotspot yang sama, lalu menyerahkan isi permintaan ke inti
 * server JavaScript di WebView lewat {@link AkCoreHost}. Tidak butuh internet,
 * tidak butuh Node.js di Android, dan tidak butuh VPS.
 */
public final class AkServer {

    public interface Listener {
        void onState(String state, int clients);
    }

    private static final int MAX_HEADER = 32 * 1024;
    private static final int MAX_BODY = 12 * 1024 * 1024;
    private static final long DISPATCH_TIMEOUT = 15000L;

    private final Context context;
    private final int port;
    private final Map<String, WsConn> connections = new ConcurrentHashMap<>();
    private final AtomicInteger seq = new AtomicInteger();
    private volatile boolean running;
    private ServerSocket serverSocket;
    private Thread acceptThread;
    private volatile WebView webView;
    private PowerManager.WakeLock wakeLock;
    private Listener listener;

    public AkServer(Context context, int port) {
        this.context = context.getApplicationContext();
        this.port = port;
    }

    public int getPort() {
        return port;
    }

    public boolean isRunning() {
        return running;
    }

    public int clientCount() {
        return connections.size();
    }

    /** Jejak perangkat yang menghubungi server (10 menit terakhir) — untuk diagnosa. */
    private final Map<String, long[]> peers = new ConcurrentHashMap<>();
    private static final long PEER_TTL = 10 * 60 * 1000L;

    private void notePeer(String ip) {
        if (ip == null) return;
        String key = ip.trim();
        if (key.isEmpty()) return;
        long now = System.currentTimeMillis();
        long[] cur = peers.get(key);
        if (cur == null) {
            peers.put(key, new long[]{now, 1L});
        } else {
            cur[0] = now;
            cur[1] = cur[1] + 1L;
        }
        if (peers.size() > 32) {
            String oldest = null;
            long oldestAt = Long.MAX_VALUE;
            for (Map.Entry<String, long[]> e : peers.entrySet()) {
                if (!e.getKey().equals(key) && e.getValue()[0] < oldestAt) {
                    oldestAt = e.getValue()[0];
                    oldest = e.getKey();
                }
            }
            if (oldest != null) peers.remove(oldest);
        }
    }

    /** [{ip, last, hits, self}] diurutkan dari yang paling baru, maksimal 8. */
    public JSONArray recentPeers() {
        long now = System.currentTimeMillis();
        List<String> lokal = localAddresses();
        List<Map.Entry<String, long[]>> list = new ArrayList<>(peers.entrySet());
        List<JSONObject> rows = new ArrayList<>();
        for (Map.Entry<String, long[]> e : list) {
            long last = e.getValue()[0];
            if (now - last > PEER_TTL) continue;
            JSONObject o = new JSONObject();
            try {
                String ip = e.getKey();
                o.put("ip", ip);
                o.put("last", last);
                o.put("hits", e.getValue()[1]);
                boolean self = ip.equals("127.0.0.1") || ip.equals("::1") || lokal.contains(ip);
                o.put("self", self);
            } catch (Exception ignored) {
                continue;
            }
            rows.add(o);
        }
        rows.sort((a, b) -> Long.compare(b.optLong("last"), a.optLong("last")));
        JSONArray out = new JSONArray();
        for (int i = 0; i < rows.size() && i < 8; i++) out.put(rows.get(i));
        return out;
    }

    public void setWebView(WebView webView) {
        this.webView = webView;
    }

    public void setListener(Listener listener) {
        this.listener = listener;
    }

    /** @return pesan kesalahan, atau string kosong bila berhasil. */
    public synchronized String start() {
        if (running) return "";
        try {
            ServerSocket socket = new ServerSocket();
            socket.setReuseAddress(true);
            socket.bind(new InetSocketAddress("0.0.0.0", port), 64);
            serverSocket = socket;
            running = true;
            acceptThread = new Thread(this::acceptLoop, "ak-server-accept");
            acceptThread.setDaemon(true);
            acceptThread.start();
            acquireWakeLock();
            AkLog.i("server lokal aktif di 0.0.0.0:" + port);
            // HP Scanner menemukan alamat ini otomatis lewat siaran UDP.
            AkDiscovery.setPort(port);
            AkDiscovery.startResponder();
            notifyState();
            return "";
        } catch (Exception e) {
            running = false;
            AkLog.e("gagal membuka port " + port + ": " + e.getMessage());
            return "Port " + port + " tidak bisa dibuka: " + e.getMessage();
        }
    }

    public synchronized void stop() {
        running = false;
        ServerSocket socket = serverSocket;
        serverSocket = null;
        if (socket != null) {
            try {
                socket.close();
            } catch (Exception ignored) {
            }
        }
        for (WsConn conn : new ArrayList<>(connections.values())) {
            conn.sendRaw(AkFrames.close("server berhenti", false));
            try {
                conn.socket.close();
            } catch (Exception ignored) {
            }
        }
        connections.clear();
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Exception ignored) {
            }
        }
        wakeLock = null;
        AkDiscovery.stopResponder();
        AkLog.i("server lokal dihentikan");
        notifyState();
    }

    public void setWebViewIfNull(WebView view) {
        if (webView == null) webView = view;
    }

    /* ------------------------------------------------------------ terima koneksi */

    private void acceptLoop() {
        while (running) {
            try {
                Socket socket = serverSocket.accept();
                socket.setTcpNoDelay(true);
                socket.setSoTimeout(120000);
                Thread t = new Thread(() -> handle(socket), "ak-conn-" + seq.incrementAndGet());
                t.setDaemon(true);
                t.start();
            } catch (Exception e) {
                if (running) AkLog.e("accept: " + e.getMessage());
                break;
            }
        }
    }

    private void handle(Socket socket) {
        try {
            socket.setSoTimeout(30000);
            InputStream raw = new BufferedInputStream(socket.getInputStream(), 16 * 1024);
            OutputStream out = socket.getOutputStream();

            String requestLine = readLine(raw, 4096);
            if (requestLine == null || requestLine.isEmpty()) {
                closeQuietly(socket);
                return;
            }
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                writeHttp(out, 400, errorJson("bad_request", "Permintaan tidak sah"));
                closeQuietly(socket);
                return;
            }
            String method = parts[0].toUpperCase(Locale.US);
            String target = parts[1];
            try {
                if (socket.getInetAddress() != null) notePeer(socket.getInetAddress().getHostAddress());
            } catch (Exception ignored) {
            }

            Map<String, String> headers = new LinkedHashMap<>();
            int headerBytes = 0;
            String line;
            while ((line = readLine(raw, 8192)) != null && !line.isEmpty()) {
                headerBytes += line.length();
                if (headerBytes > MAX_HEADER) {
                    writeHttp(out, 431, errorJson("header_too_large", "Header terlalu besar"));
                    closeQuietly(socket);
                    return;
                }
                int idx = line.indexOf(':');
                if (idx > 0) {
                    headers.put(line.substring(0, idx).trim().toLowerCase(Locale.US), line.substring(idx + 1).trim());
                }
            }

            String upgrade = headers.get("upgrade");
            if (upgrade != null && upgrade.toLowerCase(Locale.US).contains("websocket")) {
                handleWebSocket(socket, raw, out, target, headers);
                return;
            }

            String path = target;
            String query = "";
            int q = target.indexOf('?');
            if (q >= 0) {
                path = target.substring(0, q);
                query = target.substring(q + 1);
            }

            int contentLength = 0;
            String cl = headers.get("content-length");
            if (cl != null && !cl.isEmpty()) {
                try {
                    contentLength = Integer.parseInt(cl.trim());
                } catch (Exception e) {
                    contentLength = 0;
                }
            }
            if (contentLength > MAX_BODY) {
                writeHttp(out, 413, errorJson("too_large", "Isi permintaan terlalu besar"));
                closeQuietly(socket);
                return;
            }
            byte[] body = new byte[Math.max(0, contentLength)];
            if (contentLength > 0) readFully(raw, body, contentLength);

            if (method.equals("OPTIONS")) {
                writeHttp(out, 204, null);
                closeQuietly(socket);
                return;
            }

            // Browser PC/laptop: selain API, sajikan aplikasi web dari assets/public.
            // HP Operator tetap memakai WebView, jadi ini hanya dipakai perangkat lain di LAN.
            if (!path.startsWith("/api/") && (method.equals("GET") || method.equals("HEAD"))) {
                if (serveWeb(out, method, path)) {
                    closeQuietly(socket);
                    return;
                }
            }

            JSONObject payload = new JSONObject();
            payload.put("kind", "http");
            payload.put("method", method);
            payload.put("path", path);
            payload.put("query", parseQuery(query));
            payload.put("ip", socket.getInetAddress() == null ? "" : socket.getInetAddress().getHostAddress());
            String bodyText = new String(body, "UTF-8");
            if (bodyText.trim().isEmpty()) {
                payload.put("body", new JSONObject());
            } else {
                try {
                    payload.put("body", new JSONObject(bodyText));
                } catch (Exception e) {
                    writeHttp(out, 400, errorJson("bad_json", "Isi permintaan bukan JSON"));
                    closeQuietly(socket);
                    return;
                }
            }
            String auth = headers.get("authorization");
            if (auth != null && auth.regionMatches(true, 0, "Bearer ", 0, 7)) {
                payload.put("token", auth.substring(7).trim());
            } else {
                payload.put("token", JSONObject.NULL);
            }

            JSONObject result = AkCoreHost.dispatch(webView, payload, DISPATCH_TIMEOUT);
            flushOut(result.optJSONArray("out"));
            int status = result.optInt("status", 500);
            JSONObject json = result.optJSONObject("json");
            writeHttp(out, status, json == null ? errorJson("server_error", "Tidak ada jawaban") : json);
            closeQuietly(socket);
        } catch (Exception e) {
            AkLog.e("koneksi gagal: " + e.getMessage());
            closeQuietly(socket);
        }
    }

    /* --------------------------------------------------------------- websocket */

    private void handleWebSocket(Socket socket, InputStream raw, OutputStream out,
                                 String target, Map<String, String> headers) throws Exception {
        String key = headers.get("sec-websocket-key");
        if (key == null || key.isEmpty()) {
            writeHttp(out, 400, errorJson("bad_handshake", "Sec-WebSocket-Key tidak ada"));
            closeQuietly(socket);
            return;
        }
        String accept = AkFrames.acceptKey(key);
        String response = "HTTP/1.1 101 Switching Protocols\r\n"
                + "Upgrade: websocket\r\n"
                + "Connection: Upgrade\r\n"
                + "Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
        out.write(response.getBytes("UTF-8"));
        out.flush();

        String connId = "c" + seq.incrementAndGet();
        WsConn conn = new WsConn(connId, socket, out);
        connections.put(connId, conn);
        notifyState();
        try {
            JSONObject open = new JSONObject();
            open.put("kind", "ws.open");
            open.put("connId", connId);
            open.put("token", param(target, "token"));
            open.put("ip", socket.getInetAddress() == null ? "" : socket.getInetAddress().getHostAddress());
            JSONObject opened = AkCoreHost.dispatch(webView, open, DISPATCH_TIMEOUT);
            flushOut(opened.optJSONArray("out"));
            if (opened.optInt("status", 0) != 200) {
                conn.sendRaw(AkFrames.close("unauthorized", false));
                return;
            }
            socket.setSoTimeout(0);
            while (running) {
                AkFrames.Frame frame = AkFrames.read(raw);
                if (frame == null) break;
                if (frame.opcode == AkFrames.OP_CLOSE) break;
                if (frame.opcode == AkFrames.OP_PING) {
                    conn.sendRaw(AkFrames.encode(AkFrames.OP_PONG, frame.data, false));
                    continue;
                }
                if (frame.opcode == AkFrames.OP_PONG) continue;
                if (frame.opcode != AkFrames.OP_TEXT) continue;
                JSONObject msg = new JSONObject();
                msg.put("kind", "ws.msg");
                msg.put("connId", connId);
                msg.put("data", frame.text());
                JSONObject result = AkCoreHost.dispatch(webView, msg, DISPATCH_TIMEOUT);
                flushOut(result.optJSONArray("out"));
            }
        } finally {
            connections.remove(connId);
            try {
                JSONObject close = new JSONObject();
                close.put("kind", "ws.close");
                close.put("connId", connId);
                flushOut(AkCoreHost.dispatch(webView, close, 5000).optJSONArray("out"));
            } catch (Exception ignored) {
            }
            closeQuietly(socket);
            notifyState();
        }
    }

    /** Kirim pesan realtime hasil inti server ke koneksi WebSocket tujuan. */
    private void flushOut(JSONArray out) {
        if (out == null) return;
        for (int i = 0; i < out.length(); i++) {
            JSONObject item = out.optJSONObject(i);
            if (item == null) continue;
            String connId = item.optString("connId", "");
            String data = item.optString("data", "");
            if (connId.isEmpty() || data.isEmpty()) continue;
            WsConn target = connections.get(connId);
            if (target != null) target.send(data);
        }
    }

    private void notifyState() {
        Listener l = listener;
        if (l == null) return;
        try {
            l.onState(running ? "running" : "stopped", connections.size());
        } catch (Exception ignored) {
        }
    }

    /* ------------------------------------------------------------------ bantu */

    public static List<String> localAddresses() {
        List<String> out = new ArrayList<>();
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        out.add(addr.getHostAddress());
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    /**
     * Daftar alamat IPv4 + jenis antarmuka, agar pengguna tahu alamat mana yang harus
     * dibuka dari PC/HP lain (Wi-Fi vs hotspot vs USB).
     */
    public static JSONArray addressList() {
        JSONArray out = new JSONArray();
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                String name = nif.getName() == null ? "" : nif.getName();
                String lower = name.toLowerCase(Locale.US);
                String kind = "lain";
                if (lower.startsWith("wlan")) kind = "wifi";
                else if (lower.startsWith("ap") || lower.startsWith("swlan") || lower.startsWith("softap")
                        || lower.startsWith("wifi") && lower.contains("p2p")) kind = "hotspot";
                else if (lower.startsWith("rmnet") || lower.startsWith("ccmni") || lower.startsWith("pdp")) kind = "seluler";
                else if (lower.startsWith("usb") || lower.startsWith("rndis")) kind = "usb";
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (!(addr instanceof Inet4Address) || addr.isLoopbackAddress()) continue;
                    int first = addr.getAddress()[0] & 0xFF;
                    int second = addr.getAddress()[1] & 0xFF;
                    if (first == 169 && second == 254) continue;         // link-local: tidak bisa dipakai
                    JSONObject item = new JSONObject();
                    item.put("ip", addr.getHostAddress());
                    item.put("iface", name);
                    item.put("kind", kind);
                    out.put(item);
                }
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    private static String param(String target, String name) {
        int q = target.indexOf('?');
        if (q < 0) return "";
        String query = target.substring(q + 1);
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            String k = pair.substring(0, eq);
            if (!k.equals(name)) continue;
            try {
                return URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
            } catch (Exception e) {
                return pair.substring(eq + 1);
            }
        }
        return "";
    }

    private static JSONObject parseQuery(String query) {
        JSONObject out = new JSONObject();
        if (query == null || query.isEmpty()) return out;
        for (String pair : query.split("&")) {
            if (pair.isEmpty()) continue;
            int eq = pair.indexOf('=');
            try {
                if (eq < 0) out.put(URLDecoder.decode(pair, "UTF-8"), "");
                else out.put(URLDecoder.decode(pair.substring(0, eq), "UTF-8"),
                        URLDecoder.decode(pair.substring(eq + 1), "UTF-8"));
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private static JSONObject errorJson(String code, String message) {
        JSONObject json = new JSONObject();
        try {
            json.put("error", code);
            json.put("message", message);
        } catch (Exception ignored) {
        }
        return json;
    }

    /* ------------------------------------------------------- aplikasi web (LAN) */

    /**
     * Menyajikan berkas aplikasi (index.html, js, css, gambar) kepada browser PC/laptop.
     * Tanpa ini, perangkat lain hanya mendapat API dan halaman tidak bisa dibuka.
     *
     * @return true bila berkas ditemukan dan sudah dikirim.
     */
    private boolean serveWeb(OutputStream out, String method, String path) {
        String rel = path == null ? "" : path;
        if (rel.startsWith("/")) rel = rel.substring(1);
        if (rel.isEmpty() || rel.endsWith("/")) rel += "index.html";
        if (rel.contains("..") || rel.contains("\\")) return false;
        // Jangan bocorkan berkas konfigurasi internal Capacitor.
        if (rel.startsWith("capacitor.") || rel.startsWith("cordova")) return false;

        byte[] data = readAsset("public/" + rel);
        if (data == null && rel.indexOf('.') < 0) data = readAsset("public/index.html");
        if (data == null) return false;

        String mime = mimeOf(rel);
        try {
            StringBuilder head = new StringBuilder();
            head.append("HTTP/1.1 200 OK\r\n")
                    .append("Content-Type: ").append(mime).append("\r\n")
                    .append("Content-Length: ").append(data.length).append("\r\n")
                    .append("Access-Control-Allow-Origin: *\r\n")
                    .append("Cache-Control: ").append(mime.startsWith("text/html") ? "no-store" : "public, max-age=300").append("\r\n")
                    .append("X-Content-Type-Options: nosniff\r\n")
                    .append("Connection: close\r\n\r\n");
            out.write(head.toString().getBytes("UTF-8"));
            if (!"HEAD".equals(method)) out.write(data);
            out.flush();
            return true;
        } catch (IOException e) {
            AkLog.e("kirim web: " + e.getMessage());
            return true;
        }
    }

    private byte[] readAsset(String name) {
        InputStream in = null;
        try {
            in = context.getAssets().open(name);
            ByteArrayOutputStream buf = new ByteArrayOutputStream(Math.max(1024, in.available()));
            byte[] chunk = new byte[16 * 1024];
            int n;
            while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
            return buf.toByteArray();
        } catch (Exception e) {
            return null;
        } finally {
            if (in != null) try { in.close(); } catch (IOException ignored) {}
        }
    }

    private static String mimeOf(String name) {
        String n = name.toLowerCase(Locale.US);
        if (n.endsWith(".html") || n.endsWith(".htm")) return "text/html; charset=utf-8";
        if (n.endsWith(".js") || n.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (n.endsWith(".css")) return "text/css; charset=utf-8";
        if (n.endsWith(".json") || n.endsWith(".map")) return "application/json; charset=utf-8";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".ico")) return "image/x-icon";
        if (n.endsWith(".woff2")) return "font/woff2";
        if (n.endsWith(".woff")) return "font/woff";
        if (n.endsWith(".mp3")) return "audio/mpeg";
        if (n.endsWith(".mp4")) return "video/mp4";
        if (n.endsWith(".txt")) return "text/plain; charset=utf-8";
        if (n.endsWith(".webmanifest")) return "application/manifest+json";
        return "application/octet-stream";
    }

    private static void writeHttp(OutputStream out, int status, JSONObject json) throws IOException {
        byte[] body = (json == null ? new byte[0] : json.toString().getBytes("UTF-8"));
        StringBuilder head = new StringBuilder();
        head.append("HTTP/1.1 ").append(status).append(' ').append(reason(status)).append("\r\n")
                .append("Content-Type: application/json; charset=utf-8\r\n")
                .append("Content-Length: ").append(body.length).append("\r\n")
                .append("Access-Control-Allow-Origin: *\r\n")
                .append("Access-Control-Allow-Headers: Content-Type, Authorization\r\n")
                .append("Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS\r\n")
                .append("Cache-Control: no-store\r\n")
                .append("Connection: close\r\n\r\n");
        out.write(head.toString().getBytes("UTF-8"));
        if (body.length > 0) out.write(body);
        out.flush();
    }

    private static String reason(int status) {
        switch (status) {
            case 200: return "OK";
            case 204: return "No Content";
            case 400: return "Bad Request";
            case 401: return "Unauthorized";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 409: return "Conflict";
            case 413: return "Payload Too Large";
            case 429: return "Too Many Requests";
            case 431: return "Request Header Fields Too Large";
            case 500: return "Internal Server Error";
            case 503: return "Service Unavailable";
            default: return "OK";
        }
    }

    private static String readLine(InputStream in, int max) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') buf.write(b);
            if (buf.size() > max) throw new IOException("baris terlalu panjang");
        }
        if (b == -1 && buf.size() == 0) return null;
        return buf.toString("UTF-8");
    }

    private static void readFully(InputStream in, byte[] buf, int length) throws IOException {
        int read = 0;
        while (read < length) {
            int n = in.read(buf, read, length - read);
            if (n < 0) throw new IOException("koneksi ditutup sebelum isi selesai");
            read += n;
        }
    }

    private static void closeQuietly(Socket socket) {
        try {
            socket.close();
        } catch (Exception ignored) {
        }
    }

    private void acquireWakeLock() {
        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AmanahKu:localServer");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(12 * 60 * 60 * 1000L);
        } catch (Exception e) {
            AkLog.e("wakelock: " + e.getMessage());
        }
    }

    /** Satu koneksi WebSocket aktif (dipakai untuk mengirim pesan realtime). */
    private static final class WsConn {
        final String id;
        final Socket socket;
        final OutputStream out;

        WsConn(String id, Socket socket, OutputStream out) {
            this.id = id;
            this.socket = socket;
            this.out = out;
        }

        void send(String text) {
            sendRaw(AkFrames.text(text, false));
        }

        void sendRaw(byte[] frame) {
            try {
                AkFrames.write(out, frame);
            } catch (IOException e) {
                try {
                    socket.close();
                } catch (Exception ignored) {
                }
            }
        }
    }
}
