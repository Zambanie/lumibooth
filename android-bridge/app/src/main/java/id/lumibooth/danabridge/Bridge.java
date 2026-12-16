package id.lumibooth.danabridge;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONObject;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Konfigurasi + pengiriman notifikasi ke webhook LumiBooth. */
final class Bridge {
    static final String PREFS = "bridge";
    static final String KEY_URL = "url";
    static final String KEY_SECRET = "secret";
    static final String KEY_ENABLED = "enabled";
    static final String KEY_LOG = "log";

    private Bridge() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void log(Context c, String msg) {
        String ts = new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date());
        SharedPreferences p = prefs(c);
        String prev = p.getString(KEY_LOG, "");
        String next = ts + "  " + msg + "\n" + prev;
        if (next.length() > 4000) next = next.substring(0, 4000);
        p.edit().putString(KEY_LOG, next).apply();
    }

    /** Kirim ke LumiBooth. Dipanggil dari thread latar belakang. Mengembalikan pesan hasil. */
    static String send(Context c, String title, String text) {
        SharedPreferences p = prefs(c);
        String url = p.getString(KEY_URL, "").trim();
        String secret = p.getString(KEY_SECRET, "").trim();
        if (url.isEmpty() || secret.isEmpty()) return "URL/Secret belum diisi";

        String last = "Gagal";
        for (int attempt = 1; attempt <= 3; attempt++) {
            HttpURLConnection con = null;
            try {
                JSONObject body = new JSONObject();
                body.put("title", title == null ? "" : title);
                body.put("text", text == null ? "" : text);
                byte[] data = body.toString().getBytes(StandardCharsets.UTF_8);

                con = (HttpURLConnection) new URL(url).openConnection();
                con.setRequestMethod("POST");
                con.setConnectTimeout(5000);
                con.setReadTimeout(8000);
                con.setDoOutput(true);
                con.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                con.setRequestProperty("X-Booth-Secret", secret);
                try (OutputStream os = con.getOutputStream()) { os.write(data); }

                int code = con.getResponseCode();
                InputStream is = code >= 400 ? con.getErrorStream() : con.getInputStream();
                String resp = "";
                if (is != null) {
                    byte[] buf = new byte[2048];
                    int n = is.read(buf);
                    resp = n > 0 ? new String(buf, 0, n, StandardCharsets.UTF_8) : "";
                    is.close();
                }
                if (code == 403) return "Ditolak: Secret salah";
                if (code >= 200 && code < 300) {
                    if (resp.contains("\"matched\":true")) return "Terkirim, transaksi COCOK, sesi dibuka";
                    return "Terkirim (terhubung ke LumiBooth)";
                }
                last = "HTTP " + code;
            } catch (Exception e) {
                last = "Tidak terhubung: " + e.getClass().getSimpleName();
            } finally {
                if (con != null) con.disconnect();
            }
            try { Thread.sleep(1500L * attempt); } catch (InterruptedException ignored) { break; }
        }
        return last + " (cek WiFi sama & laptop menyala)";
    }
}
