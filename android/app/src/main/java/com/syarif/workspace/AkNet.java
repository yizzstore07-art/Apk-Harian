package com.syarif.workspace;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.net.URLEncoder;

/** Klien jaringan native untuk HP Scanner: HTTP + WebSocket ke HP Operator. */
final class AkNet {

    private AkNet() {
    }

    static final class Result {
        int status;
        String body = "";
        String error = "";
    }

    static URL url(String baseUrl, String path) throws Exception {
        String base = baseUrl == null ? "" : baseUrl.trim();
        if (!base.startsWith("http://") && !base.startsWith("https://")) base = "http://" + base;
        while (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        return new URL(base + path);
    }

    static Result request(String baseUrl, String method, String path, String token, String bodyJson, int timeoutMs) {
        Result res = new Result();
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) url(baseUrl, path).openConnection();
            conn.setRequestMethod(method == null ? "GET" : method.toUpperCase(java.util.Locale.US));
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(timeoutMs <= 0 ? 30000 : Math.max(30000, timeoutMs));
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("Accept", "application/json");
            if (token != null && !token.isEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer " + token);
            }
            // "close": server sederhana di APK menutup soket setiap jawaban — hindari
            // keep-alive yang membuat permintaan POST menggantung.
            conn.setRequestProperty("Connection", "close");
            boolean hasBody = bodyJson != null && !bodyJson.isEmpty()
                    && !conn.getRequestMethod().equals("GET") && !conn.getRequestMethod().equals("HEAD");
            if (hasBody) {
                // Ditulis tanpa streaming mode: OkHttp mengirim Content-Length yang pasti
                // (dulu fixed-length streaming membuat sebagian HP gagal di POST /api/setup).
                byte[] payload = bodyJson.getBytes("UTF-8");
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(payload.length);
                OutputStream out = conn.getOutputStream();
                try {
                    out.write(payload);
                    out.flush();
                } finally {
                    out.close();
                }
            }
            res.status = conn.getResponseCode();
            InputStream in = res.status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            res.body = readAll(in);
        } catch (Exception e) {
            res.status = 0;
            res.error = e.getMessage() == null ? e.toString() : e.getMessage();
            AkLog.e("permintaan ke server gagal: " + res.error);
        } finally {
            if (conn != null) conn.disconnect();
        }
        return res;
    }

    private static String readAll(InputStream in) throws IOException {
        if (in == null) return "";
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int n;
        while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
        return buf.toString("UTF-8");
    }

    /** Koneksi WebSocket ke server Operator (pesan realtime). */
    static final class Ws {

        interface Listener {
            void onMessage(String text);

            void onClosed(String reason);
        }

        private final Socket socket;
        private final OutputStream out;
        private volatile boolean closed;
        private Listener listener;

        private Ws(Socket socket, OutputStream out) {
            this.socket = socket;
            this.out = out;
        }

        static Ws open(String baseUrl, String token, int timeoutMs) throws Exception {
            URL u = url(baseUrl, "/ws?token=" + URLEncoder.encode(token == null ? "" : token, "UTF-8"));
            String host = u.getHost();
            int port = u.getPort() > 0 ? u.getPort() : ("https".equals(u.getProtocol()) ? 443 : 80);
            String path = u.getFile() == null || u.getFile().isEmpty() ? "/ws" : u.getFile();

            Socket socket = new Socket();
            socket.connect(new InetSocketAddress(host, port), 5000);
            socket.setTcpNoDelay(true);
            socket.setSoTimeout(0);

            OutputStream out = socket.getOutputStream();
            InputStream in = new BufferedInputStream(socket.getInputStream(), 8192);
            String key = AkFrames.randomKey();
            String request = "GET " + path + " HTTP/1.1\r\n"
                    + "Host: " + host + ":" + port + "\r\n"
                    + "Upgrade: websocket\r\n"
                    + "Connection: Upgrade\r\n"
                    + "Sec-WebSocket-Key: " + key + "\r\n"
                    + "Sec-WebSocket-Version: 13\r\n"
                    + "User-Agent: " + AkCoreHost.userAgentSuffix() + "\r\n\r\n";
            out.write(request.getBytes("UTF-8"));
            out.flush();

            String statusLine = readLine(in);
            if (statusLine == null || !statusLine.contains("101")) {
                try {
                    socket.close();
                } catch (Exception ignored) {
                }
                throw new IOException("jabat tangan WebSocket ditolak: " + statusLine);
            }
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                // lewati header jabat tangan
            }
            Ws ws = new Ws(socket, out);
            ws.startReader(in);
            return ws;
        }

        private void startReader(InputStream in) {
            Thread t = new Thread(() -> {
                String reason = "terputus";
                try {
                    while (!closed) {
                        AkFrames.Frame frame = AkFrames.read(in);
                        if (frame == null) break;
                        if (frame.opcode == AkFrames.OP_TEXT) {
                            if (listener != null) listener.onMessage(frame.text());
                        } else if (frame.opcode == AkFrames.OP_PING) {
                            AkFrames.write(out, AkFrames.encode(AkFrames.OP_PONG, frame.data, true));
                        } else if (frame.opcode == AkFrames.OP_CLOSE) {
                            reason = "ditutup server";
                            break;
                        }
                    }
                } catch (Exception e) {
                    reason = e.getMessage() == null ? e.toString() : e.getMessage();
                } finally {
                    closed = true;
                    try {
                        socket.close();
                    } catch (Exception ignored) {
                    }
                    if (listener != null) listener.onClosed(reason);
                }
            }, "ak-ws-client");
            t.setDaemon(true);
            t.start();
        }

        void setListener(Listener listener) {
            this.listener = listener;
        }

        void send(String text) {
            if (closed) return;
            try {
                AkFrames.write(out, AkFrames.text(text, true));
            } catch (IOException e) {
                AkLog.e("kirim WebSocket gagal: " + e.getMessage());
            }
        }

        void close() {
            if (closed) return;
            closed = true;
            try {
                AkFrames.write(out, AkFrames.close("tutup", true));
            } catch (Exception ignored) {
            }
            try {
                socket.close();
            } catch (Exception ignored) {
            }
        }

        private static String readLine(InputStream in) throws IOException {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            int b;
            while ((b = in.read()) != -1) {
                if (b == '\n') break;
                if (b != '\r') buf.write(b);
                if (buf.size() > 8192) throw new IOException("header terlalu panjang");
            }
            if (b == -1 && buf.size() == 0) return null;
            return buf.toString("UTF-8");
        }
    }
}
