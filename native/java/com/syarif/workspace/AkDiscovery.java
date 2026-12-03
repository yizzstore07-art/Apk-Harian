package com.syarif.workspace;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Penemuan server otomatis di jaringan lokal (UDP broadcast).
 *
 * <p>HP Operator menjalankan "penjawab": siapa pun yang mengirim
 * {@code AMANAHKU_DISCOVER_V1} ke UDP 8788 akan dibalas dengan JSON kecil
 * berisi port HTTP, Room ID, dan nama workspace. HP Scanner mengirim siaran itu
 * ke semua alamat broadcast lalu memakai balasan pertama — jadi pengguna tidak
 * perlu mengetik alamat IP sama sekali.
 *
 * <p>PIN dan kode undangan <b>tidak pernah</b> disiarkan: bergabung tetap butuh
 * undangan sah dari Owner/Operator.
 */
final class AkDiscovery {

    /** Port UDP khusus penemuan (bukan port HTTP 8787). */
    static final int PORT = 8788;

    private static final String MAGIC = "AMANAHKU_DISCOVER_V1";
    private static final String APP = "amanahku";

    private static volatile String room = "";
    private static volatile String workspaceName = "";
    private static volatile int httpPort = 8787;

    private static DatagramSocket responder;
    private static Thread responderThread;
    private static volatile boolean responderRunning;

    private AkDiscovery() {
    }

    static void setPort(int port) {
        if (port > 0) httpPort = port;
    }

    static void setInfo(String roomId, String workspaceName2, int port) {
        room = roomId == null ? "" : roomId.trim();
        workspaceName = workspaceName2 == null ? "" : workspaceName2.trim();
        setPort(port);
    }

    /** Mulai menjawab siaran penemuan (dipanggil saat server HTTP menyala). */
    static synchronized void startResponder() {
        if (responderRunning) return;
        try {
            DatagramSocket s = new DatagramSocket(null);
            s.setReuseAddress(true);
            s.setBroadcast(true);
            s.bind(new InetSocketAddress(PORT));
            responder = s;
            responderRunning = true;
            Thread t = new Thread(() -> loop(s), "ak-discovery-responder");
            t.setDaemon(true);
            responderThread = t;
            t.start();
            AkLog.i("penemuan server aktif di UDP " + PORT);
        } catch (Exception e) {
            responderRunning = false;
            AkLog.e("penemuan server gagal dibuka: " + e.getMessage());
        }
    }

    /** Berhenti menjawab siaran (dipanggil saat server dimatikan). */
    static synchronized void stopResponder() {
        responderRunning = false;
        DatagramSocket s = responder;
        responder = null;
        responderThread = null;
        if (s != null) {
            try {
                s.close();
            } catch (Exception ignored) {
            }
        }
    }

    static boolean isResponding() {
        return responderRunning;
    }

    private static void loop(DatagramSocket s) {
        byte[] buf = new byte[512];
        while (responderRunning && !s.isClosed()) {
            try {
                DatagramPacket in = new DatagramPacket(buf, buf.length);
                s.receive(in);
                String text = new String(in.getData(), 0, in.getLength(), "UTF-8").trim();
                if (!text.startsWith(MAGIC)) continue;
                byte[] reply = replyJson().getBytes("UTF-8");
                s.send(new DatagramPacket(reply, reply.length, in.getAddress(), in.getPort()));
            } catch (Exception e) {
                if (s.isClosed() || !responderRunning) break;
                AkLog.e("penemuan server: " + e.getMessage());
            }
        }
    }

    private static String replyJson() {
        try {
            JSONObject o = new JSONObject();
            o.put("app", APP);
            o.put("room", room);
            o.put("name", workspaceName);
            o.put("port", httpPort);
            return o.toString();
        } catch (Exception e) {
            return "{\"app\":\"amanahku\",\"port\":" + httpPort + "}";
        }
    }

    /**
     * Cari server di LAN.
     *
     * @return teks JSON array: {@code [{"app":"amanahku","room":"AK-..","name":"..",
     *         "port":8787,"host":"192.168.1.5","http":"http://192.168.1.5:8787"}]}
     */
    static String find(int timeoutMs) {
        int total = timeoutMs < 500 ? 1500 : Math.min(timeoutMs, 6000);
        Map<String, JSONObject> found = new LinkedHashMap<>();
        DatagramSocket sock = null;
        try {
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            sock.setSoTimeout(300);
            byte[] ask = MAGIC.getBytes("UTF-8");
            List<InetAddress> targets = broadcastTargets();
            for (InetAddress addr : targets) {
                try {
                    sock.send(new DatagramPacket(ask, ask.length, addr, PORT));
                } catch (Exception e) {
                    AkLog.e("siaran penemuan gagal ke " + addr + ": " + e.getMessage());
                }
            }
            AkLog.i("mencari server lewat " + targets.size() + " alamat broadcast");
            long deadline = System.currentTimeMillis() + total;
            byte[] buf = new byte[1024];
            while (System.currentTimeMillis() < deadline) {
                DatagramPacket in = new DatagramPacket(buf, buf.length);
                try {
                    sock.receive(in);
                } catch (SocketTimeoutException te) {
                    continue;
                }
                String text = new String(in.getData(), 0, in.getLength(), "UTF-8").trim();
                JSONObject o;
                try {
                    o = new JSONObject(text);
                } catch (Exception e) {
                    continue;
                }
                if (!APP.equals(o.optString("app"))) continue;
                String host = in.getAddress().getHostAddress();
                int port = o.optInt("port", 8787);
                String key = host + ":" + port;
                if (found.containsKey(key)) continue;
                o.put("host", host);
                o.put("port", port);
                o.put("http", "http://" + host + ":" + port);
                found.put(key, o);
                AkLog.i("server ditemukan: " + host + ":" + port);
            }
        } catch (Exception e) {
            AkLog.e("pencarian server gagal: " + e.getMessage());
        } finally {
            if (sock != null) {
                try {
                    sock.close();
                } catch (Exception ignored) {
                }
            }
        }
        JSONArray arr = new JSONArray();
        for (JSONObject o : found.values()) arr.put(o);
        return arr.toString();
    }

    private static List<InetAddress> broadcastTargets() {
        List<InetAddress> targets = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress b = ia.getBroadcast();
                    if (b != null && !targets.contains(b)) targets.add(b);
                }
            }
        } catch (Exception e) {
            AkLog.e("daftar alamat broadcast gagal: " + e.getMessage());
        }
        try {
            InetAddress all = InetAddress.getByName("255.255.255.255");
            if (!targets.contains(all)) targets.add(all);
        } catch (Exception ignored) {
        }
        return targets;
    }
}
