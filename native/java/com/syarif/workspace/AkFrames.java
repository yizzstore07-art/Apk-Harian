package com.syarif.workspace;

import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.SecureRandom;

/**
 * WebSocket (RFC 6455) sederhana: jabat tangan, baca/tulis frame teks, ping/pong, close.
 * Dipakai server di HP Operator maupun klien di HP Scanner — tanpa pustaka pihak ketiga.
 */
final class AkFrames {

    static final int OP_TEXT = 0x1;
    static final int OP_BINARY = 0x2;
    static final int OP_CLOSE = 0x8;
    static final int OP_PING = 0x9;
    static final int OP_PONG = 0xA;

    private AkFrames() {
    }

    static final class Frame {
        final int opcode;
        final byte[] data;
        final boolean fin;

        Frame(int opcode, byte[] data, boolean fin) {
            this.opcode = opcode;
            this.data = data;
            this.fin = fin;
        }

        String text() {
            try {
                return new String(data, "UTF-8");
            } catch (Exception e) {
                return "";
            }
        }
    }

    static String acceptKey(String clientKey) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-1");
        byte[] digest = md.digest((clientKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes("UTF-8"));
        return Base64.encodeToString(digest, Base64.NO_WRAP);
    }

    static String randomKey() {
        byte[] raw = new byte[16];
        new SecureRandom().nextBytes(raw);
        return Base64.encodeToString(raw, Base64.NO_WRAP);
    }

    /** Frame keluar. Klien WAJIB memakai mask; server tidak. */
    static byte[] encode(int opcode, byte[] payload, boolean mask) {
        byte[] data = payload == null ? new byte[0] : payload;
        int len = data.length;
        ByteArrayOutputStream out = new ByteArrayOutputStream(len + 14);
        out.write(0x80 | (opcode & 0x0f));
        int maskBit = mask ? 0x80 : 0;
        if (len < 126) {
            out.write(maskBit | len);
        } else if (len < 65536) {
            out.write(maskBit | 126);
            out.write((len >>> 8) & 0xff);
            out.write(len & 0xff);
        } else {
            out.write(maskBit | 127);
            long l = len;
            for (int i = 7; i >= 0; i--) out.write((int) ((l >>> (8 * i)) & 0xff));
        }
        if (mask) {
            byte[] key = new byte[4];
            new SecureRandom().nextBytes(key);
            out.write(key, 0, 4);
            for (int i = 0; i < len; i++) out.write(data[i] ^ key[i % 4]);
        } else {
            out.write(data, 0, len);
        }
        return out.toByteArray();
    }

    static byte[] text(String text, boolean mask) {
        try {
            return encode(OP_TEXT, text.getBytes("UTF-8"), mask);
        } catch (Exception e) {
            return encode(OP_TEXT, new byte[0], mask);
        }
    }

    static byte[] close(String reason, boolean mask) {
        byte[] body;
        try {
            body = reason == null ? new byte[0] : reason.getBytes("UTF-8");
        } catch (Exception e) {
            body = new byte[0];
        }
        byte[] payload = new byte[body.length + 2];
        payload[0] = 0x03;
        payload[1] = (byte) 0xE8;
        System.arraycopy(body, 0, payload, 2, body.length);
        return encode(OP_CLOSE, payload, mask);
    }

    private static int readFully(InputStream in, byte[] buf, int off, int len) throws IOException {
        int read = 0;
        while (read < len) {
            int n = in.read(buf, off + read, len - read);
            if (n < 0) throw new EOFException("koneksi ditutup");
            read += n;
        }
        return read;
    }

    /** Baca satu frame; null bila aliran berakhir. */
    static Frame read(InputStream in) throws IOException {
        int b0 = in.read();
        if (b0 < 0) return null;
        boolean fin = (b0 & 0x80) != 0;
        int opcode = b0 & 0x0f;
        int b1 = in.read();
        if (b1 < 0) return null;
        boolean masked = (b1 & 0x80) != 0;
        long len = b1 & 0x7f;
        if (len == 126) {
            byte[] ext = new byte[2];
            readFully(in, ext, 0, 2);
            len = ((ext[0] & 0xffL) << 8) | (ext[1] & 0xffL);
        } else if (len == 127) {
            byte[] ext = new byte[8];
            readFully(in, ext, 0, 8);
            len = 0;
            for (byte v : ext) len = (len << 8) | (v & 0xffL);
        }
        if (len > 8L * 1024 * 1024) throw new IOException("frame terlalu besar: " + len);
        byte[] key = new byte[4];
        if (masked) readFully(in, key, 0, 4);
        byte[] data = new byte[(int) len];
        if (len > 0) readFully(in, data, 0, (int) len);
        if (masked) {
            for (int i = 0; i < data.length; i++) data[i] ^= key[i % 4];
        }
        return new Frame(opcode, data, fin);
    }

    static void write(OutputStream out, byte[] frame) throws IOException {
        synchronized (out) {
            out.write(frame);
            out.flush();
        }
    }
}
