package com.s257.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Outline;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

public class MainActivity extends Activity {
    private static final int REQ_PERM = 41;
    private static final int REQ_FILE = 42;

    private static final class Svc {
        final String id, title, url, ua;
        final String[] hosts;
        Svc(String id, String title, String url, String ua, String... hosts) {
            this.id = id; this.title = title; this.url = url; this.ua = ua; this.hosts = hosts;
        }
    }

    private static final String DESKTOP_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

    private final Map<String, Svc> services = new LinkedHashMap<>();
    private final Map<String, WebView> views = new HashMap<>();
    private SharedPreferences prefs;
    private FrameLayout content;
    private WebView home;
    private final Map<String, TextView> navButtons = new HashMap<>();
    private ImageView homeBtn;
    private String current = null;
    private String fx = "full";
    private boolean desktop = false;
    private String defaultUa = null;
    private TextView desktopBtn;
    private static final float TARGET_HZ = 144f;
    private String docStartScript = null;

    private PermissionRequest pendingWebPerm;
    private String[] pendingAndroidPerms;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("s257", MODE_PRIVATE);
        fx = prefs.getString("fx", "full");
        desktop = prefs.getBoolean("desktop", false);
        // Discord and WhatsApp Web only serve the full web app to desktop browsers.
        services.put("discord", new Svc("discord", "Discord", "https://discord.com/app", DESKTOP_UA,
            "discord.com", "discordapp.com", "discord.gg"));
        services.put("whatsapp", new Svc("whatsapp", "WhatsApp", "https://web.whatsapp.com/", DESKTOP_UA,
            "web.whatsapp.com", "whatsapp.com"));
        services.put("instagram", new Svc("instagram", "Instagram", "https://www.instagram.com/", null,
            "instagram.com", "cdninstagram.com", "facebook.com"));

        try { docStartScript = buildScript(); } catch (Exception e) { e.printStackTrace(); }
        buildUi();
        requestAudioPermissionIfNeeded();
        showHome();
    }

    // ---------------------------------------------------------------- UI
    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density + .5f); }

    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0B0710"));

        content = new FrameLayout(this);
        root.addView(content, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
            new int[]{Color.parseColor("#3C0A19"), Color.parseColor("#180A28")});
        bar.setBackground(g);
        bar.setPadding(dp(4), dp(4), dp(4), dp(4));

        homeBtn = new ImageView(this);
        homeBtn.setScaleType(ImageView.ScaleType.CENTER_CROP);
        homeBtn.setImageBitmap(loadBitmap("dp-small.png"));
        homeBtn.setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View v, Outline o) { o.setOval(0, 0, v.getWidth(), v.getHeight()); }
        });
        homeBtn.setClipToOutline(true);
        homeBtn.setOnClickListener(v -> showHome());
        LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(dp(44), dp(44));
        hp.setMargins(dp(8), dp(2), dp(8), dp(2));
        bar.addView(homeBtn, hp);

        for (Svc s : services.values()) {
            TextView t = navText(s.title);
            t.setOnClickListener(v -> showService(s.id));
            navButtons.put(s.id, t);
            bar.addView(t, new LinearLayout.LayoutParams(0, dp(44), 1f));
        }
        desktopBtn = navText("🖥");
        desktopBtn.setTextSize(17);
        desktopBtn.setOnClickListener(v -> toggleDesktop());
        bar.addView(desktopBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));
        TextView fxBtn = navText("✦");
        fxBtn.setTextSize(18);
        fxBtn.setOnClickListener(v -> cycleFx());
        bar.addView(fxBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        setContentView(root);

        home = new WebView(this);
        home.getSettings().setJavaScriptEnabled(true);
        home.setBackgroundColor(Color.parseColor("#0B0710"));
        home.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) { v.evaluateJavascript("setFx('" + fx + "')", null); }
        });
        home.addJavascriptInterface(new HomeBridge(), "Home");
        home.loadUrl("file:///android_asset/home.html");
        content.addView(home, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private TextView navText(String label) {
        TextView t = new TextView(this);
        t.setText(label);
        t.setTextColor(Color.parseColor("#C9B3DB"));
        t.setTextSize(12);
        t.setGravity(Gravity.CENTER);
        t.setSingleLine(true);
        return t;
    }

    private Bitmap loadBitmap(String asset) {
        try (InputStream in = getAssets().open(asset)) { return BitmapFactory.decodeStream(in); }
        catch (Exception e) { return null; }
    }

    private void highlight() {
        for (Map.Entry<String, TextView> e : navButtons.entrySet()) {
            boolean on = e.getKey().equals(current);
            e.getValue().setTextColor(Color.parseColor(on ? "#FFFFFF" : "#C9B3DB"));
            GradientDrawable bg = new GradientDrawable();
            bg.setCornerRadius(dp(12));
            bg.setColor(on ? Color.parseColor("#667E22CE") : Color.TRANSPARENT);
            e.getValue().setBackground(bg);
        }
        homeBtn.setAlpha(current == null ? 1f : .7f);
        desktopBtn.setAlpha(desktop ? 1f : .4f);
    }

    // ---------------------------------------------------------------- navigation
    private void showHome() {
        for (WebView w : views.values()) w.setVisibility(View.GONE);
        home.setVisibility(View.VISIBLE);
        current = null;
        highlight();
    }

    private void showService(String id) {
        Svc s = services.get(id);
        if (s == null) return;
        WebView w = views.get(id);
        if (w == null) {
            w = createServiceView(s);
            views.put(id, w);
            content.addView(w, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            w.loadUrl(s.url);
        }
        for (Map.Entry<String, WebView> e : views.entrySet()) e.getValue().setVisibility(e.getKey().equals(id) ? View.VISIBLE : View.GONE);
        home.setVisibility(View.GONE);
        current = id;
        highlight();
    }

    private void cycleFx() {
        fx = fx.equals("full") ? "lite" : fx.equals("lite") ? "off" : "full";
        prefs.edit().putString("fx", fx).apply();
        applyFx(home);
        for (WebView w : views.values()) applyFx(w);
        android.widget.Toast.makeText(this, "Background effects: " + fx, android.widget.Toast.LENGTH_SHORT).show();
    }

    // ---------------------------------------------------------------- desktop mode
    // Services that already need the desktop site (Discord, WhatsApp) always use the desktop UA.
    // Desktop mode additionally forces it for the rest (Instagram) and lays pages out on a wide
    // desktop-sized viewport that is scaled to fit the screen.
    private void applyViewMode(WebView w, Svc s) {
        WebSettings st = w.getSettings();
        st.setUserAgentString(desktop || s.ua != null ? DESKTOP_UA : defaultUa);
        st.setUseWideViewPort(desktop);
        st.setLoadWithOverviewMode(desktop);
    }

    private void toggleDesktop() {
        desktop = !desktop;
        prefs.edit().putBoolean("desktop", desktop).apply();
        for (Map.Entry<String, WebView> e : views.entrySet()) {
            Svc s = services.get(e.getKey());
            if (s == null) continue;
            applyViewMode(e.getValue(), s);
            e.getValue().reload();
        }
        highlight();
        android.widget.Toast.makeText(this, "Desktop mode: " + (desktop ? "on" : "off"), android.widget.Toast.LENGTH_SHORT).show();
    }

    // ---------------------------------------------------------------- high refresh rate (up to 144 Hz)
    private void enableHighRefresh() {
        if (Build.VERSION.SDK_INT < 23) return;
        try {
            Display d = Build.VERSION.SDK_INT >= 30 ? getDisplay() : getWindowManager().getDefaultDisplay();
            if (d == null) return;
            Display.Mode cur = d.getMode();
            Display.Mode best = cur;
            for (Display.Mode m : d.getSupportedModes()) {
                // same resolution only, highest rate that does not exceed the 144 Hz target
                if (m.getPhysicalWidth() != cur.getPhysicalWidth() || m.getPhysicalHeight() != cur.getPhysicalHeight()) continue;
                float r = m.getRefreshRate();
                if (r <= TARGET_HZ + .5f && r > best.getRefreshRate()) best = m;
            }
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.preferredDisplayModeId = best.getModeId();
            lp.preferredRefreshRate = best.getRefreshRate();
            getWindow().setAttributes(lp);
        } catch (Exception ignored) {}
    }

    @Override protected void onResume() {
        super.onResume();
        enableHighRefresh();
    }

    private void applyFx(WebView w) {
        if (w == home) w.evaluateJavascript("setFx('" + fx + "')", null);
        else w.evaluateJavascript("document.documentElement.setAttribute('data-s257-fx','" + fx + "')", null);
    }

    @Override
    public void onBackPressed() {
        if (current != null) {
            WebView w = views.get(current);
            if (w != null && w.canGoBack()) w.goBack(); else showHome();
        } else super.onBackPressed();
    }

    // ---------------------------------------------------------------- WebView setup
    private WebView createServiceView(Svc s) {
        WebView w = new WebView(this);
        w.setBackgroundColor(Color.parseColor("#0B0710"));
        WebSettings st = w.getSettings();
        st.setJavaScriptEnabled(true);
        st.setDomStorageEnabled(true);
        st.setDatabaseEnabled(true);
        st.setMediaPlaybackRequiresUserGesture(false);
        st.setAllowFileAccess(false);
        st.setSupportZoom(true);
        st.setBuiltInZoomControls(true);
        st.setDisplayZoomControls(false);
        st.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (defaultUa == null) defaultUa = st.getUserAgentString().replace("; wv", "").replace("Version/4.0 ", "");
        applyViewMode(w, s);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(w, true);

        w.addJavascriptInterface(new NativeBridge(), "S257Native");

        // Run the s257 engine + sidebar before any page script, like the extension's document_start scripts.
        boolean docStart = false;
        if (docStartScript != null && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            Set<String> origins = new HashSet<>();
            origins.add("https://discord.com");
            origins.add("https://web.whatsapp.com");
            origins.add("https://www.instagram.com");
            try { WebViewCompat.addDocumentStartJavaScript(w, docStartScript, origins); docStart = true; }
            catch (Exception e) { e.printStackTrace(); }
        }
        final boolean usedDocStart = docStart;

        w.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, android.webkit.WebResourceRequest req) {
                Uri u = req.getUrl();
                String scheme = u.getScheme() == null ? "" : u.getScheme();
                String host = u.getHost() == null ? "" : u.getHost();
                if (scheme.equals("https")) {
                    for (String h : s.hosts) if (host.equals(h) || host.endsWith("." + h)) return false;
                }
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }
            @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
                // Fallback for old WebViews without document-start scripts (injected a little later).
                if (!usedDocStart && docStartScript != null) v.evaluateJavascript(docStartScript, null);
            }
            @Override public void onPageFinished(WebView v, String url) { applyFx(v); }
        });

        w.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> handleWebPermission(request));
            }
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try { startActivityForResult(params.createIntent(), REQ_FILE); }
                catch (Exception e) { fileCallback = null; return false; }
                return true;
            }
        });
        return w;
    }

    private final class HomeBridge {
        @JavascriptInterface public void open(String id) { runOnUiThread(() -> showService(id)); }
    }

    // ---------------------------------------------------------------- storage bridge (shared by all services)
    private final class NativeBridge {
        @JavascriptInterface public String get() { return prefs.getString("settings", "{}"); }
        @JavascriptInterface public void set(String json) {
            try {
                JSONObject all = new JSONObject(prefs.getString("settings", "{}"));
                JSONObject add = new JSONObject(json);
                Iterator<String> it = add.keys();
                while (it.hasNext()) { String k = it.next(); all.put(k, add.get(k)); }
                prefs.edit().putString("settings", all.toString()).apply();
            } catch (Exception ignored) {}
        }
        @JavascriptInterface public String fx() { return fx; }
    }

    private String readAsset(String name) throws Exception {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384]; int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }
    private String dataUri(String asset, String mime) throws Exception {
        try (InputStream in = getAssets().open(asset)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384]; int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return "data:" + mime + ";base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP);
        }
    }

    private String buildScript() throws Exception {
        String css = readAsset("inject/sidebar.css").replace("__S257_BG__", "\"" + dataUri("bg.gif", "image/gif") + "\"");
        String shim =
            "(function(){try{" +
            "var nat=function(){return window.S257Native||null};" +
            "var rd=function(){try{var n=nat();return JSON.parse(n?n.get():(localStorage.getItem('__s257')||'{}'))}catch(e){return {}}};" +
            "window.browser={storage:{local:{" +
              "get:async function(keys){var all=rd(),l=Array.isArray(keys)?keys:Object.keys(all),o={};for(var i=0;i<l.length;i++){if(l[i] in all)o[l[i]]=all[l[i]]}return o},"+
              "set:async function(obj){var n=nat();if(n){n.set(JSON.stringify(obj))}else{var a=rd();for(var k in obj)a[k]=obj[k];try{localStorage.setItem('__s257',JSON.stringify(a))}catch(e){}}}" +
            "}}};" +
            "window.__S257_DP=" + JSONObject.quote(dataUri("dp-small.png", "image/png")) + ";" +
            "var applyFx=function(){var n=nat();var m=n?n.fx():'full';if(document.documentElement)document.documentElement.setAttribute('data-s257-fx',m)};" +
            "applyFx();document.addEventListener('DOMContentLoaded',applyFx);" +
            "}catch(e){console.error('[s257] shim',e)}})();\n";
        String style =
            "(function(){function ui(){var s=document.createElement('style');s.id='s257-style';s.textContent=" + JSONObject.quote(css) +
            ";(document.head||document.documentElement).appendChild(s)}" +
            "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ui,{once:true});else ui()})();\n";
        return shim + readAsset("inject/main-world.js") + "\n" + style + readAsset("inject/sidebar.js");
    }

    // ---------------------------------------------------------------- permissions & file picker
    private void requestAudioPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_PERM + 1);
    }

    private void handleWebPermission(PermissionRequest request) {
        List<String> need = new ArrayList<>();
        for (String r : request.getResources()) {
            if (r.equals(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) need.add(Manifest.permission.RECORD_AUDIO);
            else if (r.equals(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) need.add(Manifest.permission.CAMERA);
        }
        List<String> missing = new ArrayList<>();
        for (String p : need) if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
        if (missing.isEmpty()) { request.grant(request.getResources()); return; }
        pendingWebPerm = request;
        pendingAndroidPerms = missing.toArray(new String[0]);
        requestPermissions(pendingAndroidPerms, REQ_PERM);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_PERM && pendingWebPerm != null) {
            boolean ok = results.length > 0;
            for (int r : results) if (r != PackageManager.PERMISSION_GRANTED) ok = false;
            if (ok) pendingWebPerm.grant(pendingWebPerm.getResources()); else pendingWebPerm.deny();
            pendingWebPerm = null;
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            fileCallback = null;
        }
    }

    @Override protected void onDestroy() {
        for (WebView w : views.values()) w.destroy();
        if (home != null) home.destroy();
        super.onDestroy();
    }
}
