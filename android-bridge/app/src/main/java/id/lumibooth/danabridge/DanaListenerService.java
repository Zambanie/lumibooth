package id.lumibooth.danabridge;

import android.app.Notification;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.util.LinkedHashSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Membaca notifikasi DANA "Pembayaran Masuk" dan meneruskannya ke LumiBooth. */
public class DanaListenerService extends NotificationListenerService {
    private final ExecutorService pool = Executors.newSingleThreadExecutor();
    private final LinkedHashSet<String> seen = new LinkedHashSet<>();

    @Override
    public void onListenerConnected() {
        Bridge.log(this, "Layanan notifikasi aktif");
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || !pkg.startsWith("id.dana")) return;
        if (!Bridge.prefs(this).getBoolean(Bridge.KEY_ENABLED, true)) return;

        Bundle ex = sbn.getNotification().extras;
        CharSequence t = ex.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence x = ex.getCharSequence(Notification.EXTRA_BIG_TEXT);
        if (x == null) x = ex.getCharSequence(Notification.EXTRA_TEXT);
        final String title = t == null ? "" : t.toString();
        final String text = x == null ? "" : x.toString();

        String all = (title + " " + text).toLowerCase();
        if (!all.contains("diterima") && !all.contains("pembayaran masuk")) return;

        String key = sbn.getKey() + "|" + text;
        synchronized (seen) {
            if (seen.contains(key)) return;
            seen.add(key);
            if (seen.size() > 50) seen.remove(seen.iterator().next());
        }

        pool.execute(() -> {
            String res = Bridge.send(this, title, text);
            Bridge.log(this, text + " -> " + res);
        });
    }

    @Override
    public void onDestroy() {
        pool.shutdown();
        super.onDestroy();
    }
}
