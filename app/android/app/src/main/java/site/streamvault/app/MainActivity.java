package site.streamvault.app;

import android.app.UiModeManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    /** The web view's renderer died while another screen (the player) was in front: the app is rebuilt on the way back. */
    private boolean rendererGone = false;
    private boolean resumed = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        Diagnostics.install(this);
        // The app's own native side (downloads, offline playback, updates) — see SvNativePlugin
        registerPlugin(SvNativePlugin.class);
        super.onCreate(savedInstanceState);
        WebView web = getBridge().getWebView();
        if (isTv(this) || isTablet(this)) {
            // A TV's web view is only ~960 CSS px wide (1080p at density 2) — the phone layout; so is many a
            // tablet's in landscape. Let the page set a wider viewport (app/src/tv/tvRemote.ts,
            // app/src/native/tabletLayout.ts) and fit it to the screen. A page that says device-width is unchanged.
            WebSettings settings = web.getSettings();
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
        }
        // When the renderer ends (for memory, or a crash), Capacitor would let Android end the whole app — the
        // player playing in front of it included. The dead web view goes, and the app is rebuilt when the viewer
        // comes back to it; the page then finishes what the player's answer was for (SvNativePlugin.takeNativeResult).
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                boolean crashed = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && detail != null && detail.didCrash();
                Diagnostics.note(MainActivity.this, "the page's renderer " + (crashed ? "crashed" : "was ended by Android for memory") + (resumed ? "" : " behind the player"));
                ViewGroup parent = (ViewGroup) view.getParent();
                if (parent != null) parent.removeView(view);
                view.destroy();
                if (resumed) recreate();
                else rendererGone = true;
                return true;
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        resumed = true;
        if (rendererGone) {
            rendererGone = false;
            recreate();
            return;
        }
        yieldRenderer(false);
    }

    /**
     * While Android's own player (PlayerActivity) covers the app, the page's renderer — hundreds of MB of posters
     * and layers on a TV — may be ended for memory: a 4K film needs it, and by default (important whether seen or
     * not) Android had to end the whole app instead, player included ("Interstellar: the app crashed
     * completely"). Allowed only while the player is in front, and only because its end is handled (above): the
     * rest of the time the page keeps the app's standing — a phone plays Premium in the page itself, and a
     * minute in another app mustn't cost it.
     */
    void yieldRenderer(boolean yield) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || rendererGone || getBridge() == null) return;
        WebView web = getBridge().getWebView();
        if (web == null) return;
        web.setRendererPriorityPolicy(yield ? WebView.RENDERER_PRIORITY_BOUND : WebView.RENDERER_PRIORITY_IMPORTANT, yield);
    }

    @Override
    public void onPause() {
        resumed = false;
        super.onPause();
    }

    /**
     * A tablet: Android's "large" screens and up (at least ~640x480 dp). Not smallestScreenWidthDp,
     * which leaves out the system bars: a 1920x1200 tablet at density 2 counts 568 there.
     */
    static boolean isTablet(Context context) {
        int size = context.getResources().getConfiguration().screenLayout & Configuration.SCREENLAYOUT_SIZE_MASK;
        return size >= Configuration.SCREENLAYOUT_SIZE_LARGE;
    }

    /** Android TV / Google TV: worked with a remote, on a big screen across the room. */
    static boolean isTv(Context context) {
        UiModeManager uiMode = (UiModeManager) context.getSystemService(Context.UI_MODE_SERVICE);
        if (uiMode != null && uiMode.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) return true;
        return context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
    }
}
