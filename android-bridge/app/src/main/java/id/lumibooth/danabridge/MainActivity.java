package id.lumibooth.danabridge;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.CompoundButton;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {
    private static final int BG = Color.parseColor("#14110D");
    private static final int CARD = Color.parseColor("#211C16");
    private static final int GOLD = Color.parseColor("#D4A85F");
    private static final int TEXT = Color.parseColor("#F2EBDF");
    private static final int MUTED = Color.parseColor("#A79C8C");

    private EditText urlInput, secretInput;
    private TextView accessStatus, logView;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable refresher = new Runnable() {
        @Override public void run() { refresh(); ui.postDelayed(this, 2000); }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(BG);
        SharedPreferences p = Bridge.prefs(this);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG);
        LinearLayout root = col();
        root.setPadding(dp(20), dp(28), dp(20), dp(28));
        scroll.addView(root);

        TextView h = text("LumiBooth DANA", 26, TEXT, true);
        root.addView(h);
        root.addView(text("Meneruskan notifikasi “Pembayaran Masuk” dari DANA ke LumiBooth supaya sesi foto terbuka otomatis.", 14, MUTED, false));
        gap(root, 20);

        // 1. Izin
        LinearLayout c1 = card(root, "1 · Izin akses notifikasi");
        accessStatus = text("", 14, TEXT, false);
        c1.addView(accessStatus);
        gap(c1, 10);
        c1.addView(button("Buka pengaturan izin", true, v ->
                startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))));
        gap(c1, 8);
        c1.addView(button("Matikan pembatasan baterai", false, v -> {
            try {
                startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (Exception e) {
                startActivity(new Intent(Settings.ACTION_SETTINGS));
            }
        }));

        // 2. Koneksi
        LinearLayout c2 = card(root, "2 · Koneksi ke laptop booth");
        c2.addView(text("Salin dari LumiBooth → Pengaturan → Provider “QRIS DANA Sendiri”.", 13, MUTED, false));
        gap(c2, 10);
        c2.addView(text("URL Webhook", 13, MUTED, false));
        urlInput = input("http://192.168.x.x:4820/api/payment/webhook/dana-notif", InputType.TYPE_TEXT_VARIATION_URI);
        urlInput.setText(p.getString(Bridge.KEY_URL, ""));
        c2.addView(urlInput);
        gap(c2, 10);
        c2.addView(text("Secret", 13, MUTED, false));
        secretInput = input("tempel secret di sini", InputType.TYPE_TEXT_VARIATION_PASSWORD);
        secretInput.setText(p.getString(Bridge.KEY_SECRET, ""));
        c2.addView(secretInput);
        gap(c2, 12);
        c2.addView(button("Simpan & tes koneksi", true, v -> {
            p.edit().putString(Bridge.KEY_URL, urlInput.getText().toString().trim())
                    .putString(Bridge.KEY_SECRET, secretInput.getText().toString().trim()).apply();
            Toast.makeText(this, "Menguji koneksi...", Toast.LENGTH_SHORT).show();
            new Thread(() -> {
                String res = Bridge.send(this, "Tes LumiBooth", "tes koneksi");
                Bridge.log(this, "Tes koneksi -> " + res);
                ui.post(() -> { Toast.makeText(this, res, Toast.LENGTH_LONG).show(); refresh(); });
            }).start();
        }));

        // 3. Status
        LinearLayout c3 = card(root, "3 · Aktif & riwayat");
        Switch sw = new Switch(this);
        sw.setText("Teruskan notifikasi DANA");
        sw.setTextColor(TEXT);
        sw.setChecked(p.getBoolean(Bridge.KEY_ENABLED, true));
        sw.setOnCheckedChangeListener((CompoundButton bt, boolean on) ->
                p.edit().putBoolean(Bridge.KEY_ENABLED, on).apply());
        c3.addView(sw);
        gap(c3, 10);
        logView = text("", 12, MUTED, false);
        logView.setTypeface(Typeface.MONOSPACE);
        c3.addView(logView);
        gap(c3, 8);
        c3.addView(button("Hapus riwayat", false, v -> {
            p.edit().putString(Bridge.KEY_LOG, "").apply();
            refresh();
        }));

        setContentView(scroll);
    }

    @Override protected void onResume() { super.onResume(); ui.post(refresher); }
    @Override protected void onPause() { super.onPause(); ui.removeCallbacks(refresher); }

    private void refresh() {
        boolean ok = hasAccess();
        accessStatus.setText(ok ? "✓ Izin aktif" : "✗ Belum diizinkan — tekan tombol di bawah lalu aktifkan “LumiBooth DANA”");
        accessStatus.setTextColor(ok ? Color.parseColor("#8FD19E") : Color.parseColor("#F08A7E"));
        String log = Bridge.prefs(this).getString(Bridge.KEY_LOG, "");
        logView.setText(log.isEmpty() ? "Belum ada aktivitas." : log);
    }

    private boolean hasAccess() {
        String flat = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        if (flat == null) return false;
        ComponentName me = new ComponentName(this, DanaListenerService.class);
        return flat.contains(me.flattenToString()) || flat.contains(me.flattenToShortString());
    }

    // ---- UI helpers ----
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private LinearLayout col() { LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); return l; }
    private void gap(LinearLayout l, int h) { View v = new View(this); l.addView(v, new LinearLayout.LayoutParams(1, dp(h))); }

    private TextView text(String s, int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextSize(sp); t.setTextColor(color);
        t.setLineSpacing(0, 1.15f);
        if (bold) t.setTypeface(Typeface.create("serif", Typeface.BOLD));
        return t;
    }

    private LinearLayout card(LinearLayout parent, String title) {
        LinearLayout c = col();
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(CARD); bg.setCornerRadius(dp(16)); bg.setStroke(dp(1), Color.parseColor("#3A3126"));
        c.setBackground(bg);
        c.setPadding(dp(16), dp(16), dp(16), dp(16));
        TextView t = text(title, 15, GOLD, false);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        c.addView(t);
        gap(c, 8);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.bottomMargin = dp(14);
        parent.addView(c, lp);
        return c;
    }

    private EditText input(String hint, int variation) {
        EditText e = new EditText(this);
        e.setHint(hint); e.setHintTextColor(Color.parseColor("#6E6457"));
        e.setTextColor(TEXT); e.setTextSize(14); e.setSingleLine(true);
        e.setInputType(InputType.TYPE_CLASS_TEXT | variation);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#16130F")); bg.setCornerRadius(dp(10));
        bg.setStroke(dp(1), Color.parseColor("#3A3126"));
        e.setBackground(bg);
        e.setPadding(dp(12), dp(10), dp(12), dp(10));
        return e;
    }

    private Button button(String label, boolean primary, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(label); b.setAllCaps(false); b.setTextSize(15);
        b.setTextColor(primary ? Color.parseColor("#1F1A14") : TEXT);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(primary ? GOLD : Color.TRANSPARENT); bg.setCornerRadius(dp(12));
        if (!primary) bg.setStroke(dp(1), Color.parseColor("#5A4C38"));
        b.setBackground(bg);
        b.setGravity(Gravity.CENTER);
        b.setOnClickListener(l);
        b.setStateListAnimator(null);
        return b;
    }
}
