package io.github.stratfordvik.verba;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * A thin shell around the Verba web app. The app itself (words, exercises, scheduling) is loaded
 * from the website, so updates pushed there arrive without reinstalling. This shell only adds what
 * a web page can't do reliably on Android: exact-time daily reminders, saving a backup file,
 * pronunciation audio and copying to the clipboard.
 */
public class MainActivity extends Activity {
    static final String HOME = "https://stratfordvik-pixel.github.io/verba/";
    private static final int REQ_OPEN = 1, REQ_SAVE = 2, REQ_NOTIFY = 3;
    private static final int DARK_BG = 0xFF11131A, LIGHT_BG = 0xFFFFFFFF, COBALT = 0xFF1F3FD1;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private String pendingBackup;
    private TextToSpeech tts;
    private volatile boolean ttsReady;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Reminder.createChannel(this);

        web = new WebView(this);
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        web.setBackgroundColor(night ? DARK_BG : LIGHT_BG); // no white flash before the page loads
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        web.addJavascriptInterface(new Bridge(), "VerbaNative");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (u.toString().startsWith(HOME)) return false;
                // Any other link opens in the browser, so the bridge is only ever exposed to Verba's own pages.
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException e) { /* nothing to open it */ }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("*/*");
                try {
                    startActivityForResult(Intent.createChooser(pick, "Choose a Verba backup"), REQ_OPEN);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        if (state != null) web.restoreState(state);
        else web.loadUrl(HOME);

        tts = new TextToSpeech(this, status -> {
            if (status != TextToSpeech.SUCCESS) return;
            if (tts.setLanguage(Locale.UK) < 0) tts.setLanguage(Locale.US);
            tts.setSpeechRate(0.9f);
            ttsReady = true;
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        // Let the page close a sheet, leave a session or go back to Today first.
        web.evaluateJavascript("(window.verbaBack && window.verbaBack()) ? 1 : 0", handled -> {
            if (!"1".equals(handled)) super.onBackPressed();
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = (result == RESULT_OK && data != null) ? data.getData() : null;
        if (request == REQ_OPEN) {
            if (fileCallback != null) fileCallback.onReceiveValue(uri != null ? new Uri[]{uri} : null);
            fileCallback = null;
        } else if (request == REQ_SAVE) {
            String json = pendingBackup;
            pendingBackup = null;
            boolean ok = false;
            if (uri != null && json != null) {
                try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                    if (os != null) { os.write(json.getBytes(StandardCharsets.UTF_8)); ok = true; }
                } catch (Exception e) { ok = false; }
            }
            js("window.onNativeBackup && window.onNativeBackup(" + ok + ")");
        }
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == REQ_NOTIFY) js("window.onNativePermission && window.onNativePermission()");
    }

    @Override
    protected void onDestroy() {
        if (tts != null) tts.shutdown();
        web.destroy();
        super.onDestroy();
    }

    private void js(String code) {
        runOnUiThread(() -> web.evaluateJavascript(code, null));
    }

    /** Methods the page can call as window.VerbaNative.*. They run on a background thread. */
    class Bridge {
        @JavascriptInterface
        public int version() { return 1; }

        @JavascriptInterface
        public void sync(String json) { Reminder.save(MainActivity.this, json); }

        @JavascriptInterface
        public String status() { return Reminder.status(MainActivity.this); }

        @JavascriptInterface
        public void requestNotifications() {
            if (Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY));
            } else {
                js("window.onNativePermission && window.onNativePermission()");
            }
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            runOnUiThread(() -> {
                try { startActivity(i); } catch (ActivityNotFoundException e) { /* ignore */ }
            });
        }

        @JavascriptInterface
        public void saveBackup(String fileName, String json) {
            pendingBackup = json;
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json")
                    .putExtra(Intent.EXTRA_TITLE, fileName);
            runOnUiThread(() -> {
                try {
                    startActivityForResult(i, REQ_SAVE);
                } catch (ActivityNotFoundException e) {
                    pendingBackup = null;
                    js("window.onNativeBackup && window.onNativeBackup(false)");
                }
            });
        }

        /** The page calls this when its colours change (Appearance setting or phone dark mode). */
        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void setBars(boolean dark) {
            runOnUiThread(() -> {
                Window w = getWindow();
                w.setStatusBarColor(dark ? DARK_BG : COBALT);
                w.setNavigationBarColor(dark ? DARK_BG : LIGHT_BG);
                View decor = w.getDecorView();
                int flags = decor.getSystemUiVisibility();
                flags = dark ? flags & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : flags | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                decor.setSystemUiVisibility(flags);
                web.setBackgroundColor(dark ? DARK_BG : LIGHT_BG);
            });
        }

        @JavascriptInterface
        public boolean canSpeak() { return ttsReady; }

        @JavascriptInterface
        public void speak(String text) {
            if (ttsReady) tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "verba");
        }

        @JavascriptInterface
        public void copy(String text) {
            runOnUiThread(() -> {
                ClipboardManager cm = getSystemService(ClipboardManager.class);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Verba", text));
            });
        }
    }
}
