package com.syarif.workspace;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteStatement;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Basis data SQLite server lokal (dipakai inti server di WebView lewat
 * {@link AkStoreBridge}). Skema dibuat oleh shared/ak-core.js
 * ({@code CREATE TABLE IF NOT EXISTS ...}) sehingga Node dan Android memakai
 * struktur tabel yang sama.
 */
final class AkDb extends SQLiteOpenHelper {

    private static final String NAME = "amanahku_team.db";
    private static final int VERSION = 1;
    private static volatile AkDb instance;

    private final Object lock = new Object();

    static AkDb get(Context context) {
        if (instance == null) {
            synchronized (AkDb.class) {
                if (instance == null) instance = new AkDb(context.getApplicationContext());
            }
        }
        return instance;
    }

    private AkDb(Context context) {
        super(context, NAME, null, VERSION);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        // Skema lengkap dibuat oleh inti server (ak-core.js) agar hanya ada satu sumber.
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
    }

    @Override
    public void onConfigure(SQLiteDatabase db) {
        try {
            db.setForeignKeyConstraintsEnabled(false);
        } catch (Exception ignored) {
        }
    }

    synchronized String query(String json) {
        String sql = "";
        try {
            JSONObject req = new JSONObject(json);
            sql = req.getString("sql");
            JSONArray params = req.optJSONArray("params");
            String[] args = toStringArray(params);
            JSONArray rows = new JSONArray();
            synchronized (lock) {
                SQLiteDatabase db = getWritableDatabase();
                Cursor c = db.rawQuery(sql, args);
                try {
                    String[] names = c.getColumnNames();
                    while (c.moveToNext()) {
                        JSONObject row = new JSONObject();
                        for (int i = 0; i < names.length; i++) {
                            switch (c.getType(i)) {
                                case Cursor.FIELD_TYPE_NULL:
                                    row.put(names[i], JSONObject.NULL);
                                    break;
                                case Cursor.FIELD_TYPE_INTEGER:
                                    row.put(names[i], c.getLong(i));
                                    break;
                                case Cursor.FIELD_TYPE_FLOAT:
                                    row.put(names[i], c.getDouble(i));
                                    break;
                                case Cursor.FIELD_TYPE_BLOB:
                                    row.put(names[i], "");
                                    break;
                                default:
                                    row.put(names[i], c.getString(i));
                            }
                        }
                        rows.put(row);
                    }
                } finally {
                    c.close();
                }
            }
            return rows.toString();
        } catch (Exception e) {
            AkLog.e("db.query gagal: " + e.getMessage() + " | " + sql);
            return "[]";
        }
    }

    synchronized String execute(String json) {
        JSONObject out = new JSONObject();
        String sql = "";
        try {
            JSONObject req = new JSONObject(json);
            sql = req.getString("sql");
            JSONArray params = req.optJSONArray("params");
            int changes = 0;
            synchronized (lock) {
                SQLiteDatabase db = getWritableDatabase();
                SQLiteStatement st = db.compileStatement(sql);
                try {
                    if (params != null) {
                        for (int i = 0; i < params.length(); i++) {
                            int index = i + 1;
                            Object v = params.get(i);
                            if (v == null || v == JSONObject.NULL) {
                                st.bindNull(index);
                            } else if (v instanceof Boolean) {
                                st.bindLong(index, ((Boolean) v) ? 1 : 0);
                            } else if (v instanceof Integer || v instanceof Long) {
                                st.bindLong(index, ((Number) v).longValue());
                            } else if (v instanceof Double || v instanceof Float) {
                                double d = ((Number) v).doubleValue();
                                if (d == Math.floor(d)) st.bindLong(index, (long) d);
                                else st.bindDouble(index, d);
                            } else {
                                st.bindString(index, String.valueOf(v));
                            }
                        }
                    }
                    String head = sql.trim().toLowerCase(java.util.Locale.US);
                    if (head.startsWith("insert")) {
                        changes = (int) st.executeInsert();
                        if (changes < 0) changes = 0;
                    } else if (head.startsWith("update") || head.startsWith("delete")) {
                        changes = st.executeUpdateDelete();
                        if (changes < 0) changes = 0;
                    } else {
                        st.execute();
                        changes = 1;
                    }
                } finally {
                    st.close();
                }
            }
            out.put("changes", changes);
        } catch (Exception e) {
            AkLog.e("db.execute gagal: " + e.getMessage() + " | " + sql);
            try {
                out.put("changes", 0);
                out.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
            }
        }
        return out.toString();
    }

    synchronized void exec(String sql) {
        try {
            synchronized (lock) {
                getWritableDatabase().execSQL(sql);
            }
        } catch (Exception e) {
            AkLog.e("db.exec gagal: " + e.getMessage());
        }
    }

    private static String[] toStringArray(JSONArray params) {
        if (params == null) return new String[0];
        String[] args = new String[params.length()];
        for (int i = 0; i < params.length(); i++) {
            Object v = params.opt(i);
            if (v == null || v == JSONObject.NULL) args[i] = null;
            else args[i] = String.valueOf(v);
        }
        return args;
    }

    private static Object[] toObjectArray(JSONArray params) {
        Object[] args = new Object[params.length()];
        for (int i = 0; i < params.length(); i++) {
            Object v = params.opt(i);
            if (v == null || v == JSONObject.NULL) args[i] = null;
            else if (v instanceof Number) args[i] = v;
            else args[i] = String.valueOf(v);
        }
        return args;
    }
}
