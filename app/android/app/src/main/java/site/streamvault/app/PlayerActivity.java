package site.streamvault.app;

import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.TextUtils;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.DefaultTimeBar;
import androidx.media3.ui.PlayerView;

import java.io.File;
import java.util.Collections;

/**
 * Premium on Android — phones, tablets and TVs — played by Android's own
 * player (ExoPlayer) instead of the web view. The picture goes straight to
 * the screen's video layer, decoded by the chip (HEVC included), and every
 * sound a film carries plays: the device's own decoder where it has one,
 * else FFmpeg's (media3-ffmpeg-decoder: Dolby Digital/Plus, TrueHD, DTS).
 * The web view decodes none of those, so a Dolby file there meant
 * Real-Debrid's conversion of the whole film — minutes before the first
 * frame — and its ~10 s buffer stalled whenever Real-Debrid's server sat.
 * app/src/native/nativePlayer.ts starts it; SvNativePlugin.playNative.
 *
 * The first link is usually the app's own relay (RdStreamServer), opened
 * on the title's page ahead of Play — so the start comes from memory — and
 * holding minutes of the film; then the nearest Real-Debrid server, then
 * the link it gave; then Real-Debrid's conversion (H.264 + AAC) when the
 * file's picture is one this device can't decode. If nothing plays it
 * reports an error and the app's own player takes over.
 *
 * Touch: the usual controls (tap to show; audio and subtitle tracks in their
 * settings) and a back arrow. The remote: OK plays/pauses, ← → jump 10 s
 * (and then scrub the time bar), ↑ ↓ bring the controls, Back goes back to
 * the app — which saves where the film stopped, and plays the next episode
 * when one ended.
 */
@OptIn(markerClass = UnstableApi.class)
public class PlayerActivity extends AppCompatActivity {

    private static final String TAG = "SvPlayer";

    static final String EXTRA_URLS = "urls";
    static final String EXTRA_CONVERTED_URL = "convertedUrl";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_SUBTITLE = "subtitle";
    static final String EXTRA_START_MS = "startMs";
    static final String EXTRA_AUDIO_LANG = "audioLang";
    static final String EXTRA_SUBS_PATH = "subsPath";
    static final String EXTRA_SUBS_LANG = "subsLang";

    static final String RESULT_POSITION_MS = "positionMs";
    static final String RESULT_DURATION_MS = "durationMs";
    static final String RESULT_ENDED = "ended";
    static final String RESULT_ERROR = "error";

    private static final long SEEK_MS = 10_000;
    /** A network hiccup mid-film: try the same link again this many times before giving up. */
    private static final int MAX_RETRIES = 3;
    /**
     * Mid-film and loading for this long without moving: a fresh connection
     * from where it is — what a jump ahead would do, without skipping anything.
     */
    private static final long STUCK_MS = 8_000;
    /** Android's own buffer: the relay behind it holds minutes more. */
    private static final int MAX_BUFFER_BYTES = 96 * 1024 * 1024;

    private ExoPlayer player;
    private PlayerView view;
    private View titleBar;
    private boolean tv;
    private String[] urls = new String[0];
    private String convertedUrl;
    private int urlIndex = 0;
    private boolean onConverted = false;
    private boolean started = false;
    private boolean tracksChecked = false;
    private boolean ended = false;
    private int retries = 0;
    private boolean finishing = false;
    private String error = null;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long bufferingSince = 0;
    private long openedAt = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        openedAt = SystemClock.elapsedRealtime();
        Intent intent = getIntent();
        String[] given = intent.getStringArrayExtra(EXTRA_URLS);
        if (given != null) urls = given;
        convertedUrl = intent.getStringExtra(EXTRA_CONVERTED_URL);
        tv = MainActivity.isTv(this);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Edge to edge: on a phone with a notch the picture goes round it
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        WindowInsetsControllerCompat insets = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        insets.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        insets.hide(WindowInsetsCompat.Type.systemBars());

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        view = new PlayerView(this);
        view.setShowNextButton(false);
        view.setShowPreviousButton(false);
        view.setShowSubtitleButton(true);
        view.setControllerShowTimeoutMs(tv ? 4000 : 3000);
        view.setKeepScreenOn(true);
        root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        titleBar = buildTitleBar(intent.getStringExtra(EXTRA_TITLE), intent.getStringExtra(EXTRA_SUBTITLE));
        root.addView(titleBar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));
        setContentView(root);
        view.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) visibility -> titleBar.setVisibility(visibility));

        // Start once 1.5 s is in (from the relay's memory, at once), keep 30-120 s within MAX_BUFFER_BYTES;
        // the buffer lives on the app's heap, shared with the relay's
        int bufferBytes = (int) Math.min(MAX_BUFFER_BYTES, Runtime.getRuntime().maxMemory() / 4);
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(30_000, 120_000, 1_500, 3_000)
            .setTargetBufferBytes(bufferBytes)
            .setPrioritizeTimeOverSizeThresholds(false)
            .build();
        // Every sound plays: the device's decoder first, FFmpeg's where it has none (Dolby, DTS, TrueHD)
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(this)
            .setEnableDecoderFallback(true)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)
            .setUserAgent("StreamVault");
        AudioAttributes movie = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();
        player = new ExoPlayer.Builder(this, renderers)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(http))
            .setSeekBackIncrementMs(SEEK_MS)
            .setSeekForwardIncrementMs(SEEK_MS)
            // A call or another app's sound pauses the film; headphones unplugged too
            .setAudioAttributes(movie, true)
            .setHandleAudioBecomingNoisy(true)
            .build();
        String audioLang = intent.getStringExtra(EXTRA_AUDIO_LANG);
        if (!TextUtils.isEmpty(audioLang)) {
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setPreferredAudioLanguage(audioLang).build());
        }
        player.addListener(listener);
        player.addAnalyticsListener(decoders);
        view.setPlayer(player);

        DefaultTimeBar timeBar = view.findViewById(androidx.media3.ui.R.id.exo_progress);
        if (timeBar != null) timeBar.setKeyTimeIncrement(SEEK_MS);

        if (urls.length == 0 && TextUtils.isEmpty(convertedUrl)) {
            error = "nothing to play";
            done();
            return;
        }
        if (urls.length == 0) onConverted = true;
        load(intent.getLongExtra(EXTRA_START_MS, 0));
        handler.postDelayed(watchdog, 1000);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                done();
            }
        });
    }

    private View buildTitleBar(String title, String subtitle) {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        // A TV's edges may be cut off (overscan); a phone's are its own
        int side = tv ? dp(48) : dp(12);
        int top = tv ? dp(28) : dp(12);
        int bottom = tv ? dp(40) : dp(28);
        bar.setPadding(side, top, side, bottom);
        bar.setBackground(new android.graphics.drawable.GradientDrawable(
            android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM, new int[] { 0xCC000000, 0x00000000 }));
        if (!tv) {
            // Touch: a way back that doesn't need the system's gesture
            ImageButton back = new ImageButton(this);
            back.setImageResource(androidx.appcompat.R.drawable.abc_ic_ab_back_material);
            back.setImageTintList(ColorStateList.valueOf(Color.WHITE));
            back.setBackgroundResource(android.R.color.transparent);
            back.setContentDescription("Back");
            back.setPadding(dp(10), dp(10), dp(10), dp(10));
            back.setOnClickListener(v -> done());
            bar.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
            // Clear of the notch and the rounded corners
            ViewCompat.setOnApplyWindowInsetsListener(bar, (v, windowInsets) -> {
                Insets cut = windowInsets.getInsets(WindowInsetsCompat.Type.displayCutout());
                v.setPadding(side + cut.left, top + cut.top, side + cut.right, bottom);
                return windowInsets;
            });
        }
        LinearLayout text = new LinearLayout(this);
        text.setOrientation(LinearLayout.VERTICAL);
        text.setPadding(tv ? 0 : dp(4), 0, 0, 0);
        TextView name = new TextView(this);
        name.setText(title == null ? "" : title);
        name.setTextColor(Color.WHITE);
        name.setTextSize(TypedValue.COMPLEX_UNIT_SP, tv ? 24 : 18);
        name.setTypeface(name.getTypeface(), android.graphics.Typeface.BOLD);
        name.setSingleLine(true);
        name.setEllipsize(TextUtils.TruncateAt.END);
        text.addView(name);
        if (!TextUtils.isEmpty(subtitle)) {
            TextView line = new TextView(this);
            line.setText(subtitle);
            line.setTextColor(0xB3FFFFFF);
            line.setTextSize(TypedValue.COMPLEX_UNIT_SP, tv ? 16 : 13);
            text.addView(line);
        }
        bar.addView(text, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        return bar;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    /** Play the current source from `positionMs`. */
    private void load(long positionMs) {
        String url = onConverted ? convertedUrl : urls[urlIndex];
        MediaItem.Builder item = new MediaItem.Builder().setUri(Uri.parse(url));
        if (onConverted) item.setMimeType(MimeTypes.APPLICATION_M3U8);
        String subsPath = getIntent().getStringExtra(EXTRA_SUBS_PATH);
        if (!TextUtils.isEmpty(subsPath) && new File(subsPath).exists()) {
            MediaItem.SubtitleConfiguration subs = new MediaItem.SubtitleConfiguration.Builder(Uri.fromFile(new File(subsPath)))
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage(getIntent().getStringExtra(EXTRA_SUBS_LANG))
                .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                .build();
            item.setSubtitleConfigurations(Collections.singletonList(subs));
        }
        tracksChecked = false;
        bufferingSince = 0;
        player.setMediaItem(item.build(), Math.max(0, positionMs));
        player.setPlayWhenReady(true);
        player.prepare();
    }

    /** The next way of playing the file, from where it is; false when there's none left. */
    private boolean nextSource() {
        long at = Math.max(0, player.getCurrentPosition());
        if (!onConverted && urlIndex + 1 < urls.length) {
            urlIndex++;
            Log.i(TAG, "Next link (" + (urlIndex + 1) + " of " + urls.length + ")");
            load(at);
            return true;
        }
        if (!onConverted && !TextUtils.isEmpty(convertedUrl)) {
            onConverted = true;
            Log.i(TAG, "Real-Debrid's conversion");
            load(at);
            return true;
        }
        return false;
    }

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onRenderedFirstFrame() {
            if (!started) Log.i(TAG, "First frame after " + (SystemClock.elapsedRealtime() - openedAt) + " ms (link " + (onConverted ? "conversion" : (urlIndex + 1) + " of " + urls.length) + ")");
            started = true;
            retries = 0;
        }

        @Override
        public void onPlaybackStateChanged(int state) {
            if (state == Player.STATE_READY) retries = 0;
            if (state == Player.STATE_ENDED) {
                ended = true;
                done();
            }
        }

        @Override
        public void onTracksChanged(@NonNull Tracks tracks) {
            if (tracksChecked || tracks.isEmpty()) return;
            tracksChecked = true;
            // A picture (or, rarely, a sound) this device can't decode: Real-Debrid's conversion has H.264 + AAC
            boolean videoFails = tracks.containsType(C.TRACK_TYPE_VIDEO) && !tracks.isTypeSupported(C.TRACK_TYPE_VIDEO);
            boolean audioFails = tracks.containsType(C.TRACK_TYPE_AUDIO) && !tracks.isTypeSupported(C.TRACK_TYPE_AUDIO);
            if ((videoFails || audioFails) && !onConverted) {
                Log.w(TAG, "Can't decode the file's " + (videoFails ? "picture" : "sound"));
                if (!nextConvertedSource()) {
                    error = videoFails ? "video-unsupported" : "audio-unsupported";
                    done();
                }
            }
        }

        @Override
        public void onPlayerError(@NonNull PlaybackException e) {
            Log.w(TAG, "Playback error " + e.getErrorCodeName(), e);
            if (started && retries < MAX_RETRIES) {
                // Mid-film: the same link again, from where it stopped
                retries++;
                player.prepare();
                return;
            }
            if (nextSource()) return;
            error = e.getErrorCodeName();
            done();
        }
    };

    /** Which decoders play the film — the device's, or FFmpeg's for a sound it has none for (in the log, for when one doesn't). */
    private final AnalyticsListener decoders = new AnalyticsListener() {
        @Override
        public void onVideoDecoderInitialized(@NonNull EventTime time, @NonNull String name, long initializedMs, long initializationMs) {
            Log.i(TAG, "Picture: " + name);
        }

        @Override
        public void onAudioDecoderInitialized(@NonNull EventTime time, @NonNull String name, long initializedMs, long initializationMs) {
            Log.i(TAG, "Sound: " + name);
        }
    };

    /** Straight to Real-Debrid's conversion: another link to the same file wouldn't decode either. */
    private boolean nextConvertedSource() {
        if (TextUtils.isEmpty(convertedUrl)) return false;
        onConverted = true;
        load(Math.max(0, player.getCurrentPosition()));
        return true;
    }

    /** Loading mid-film for STUCK_MS without moving: a fresh connection from where it is (not on the conversion, which restarts). */
    private final Runnable watchdog = new Runnable() {
        @Override
        public void run() {
            if (player == null || finishing) return;
            boolean stuck = started && !onConverted && player.getPlayWhenReady() && player.getPlaybackState() == Player.STATE_BUFFERING;
            long now = SystemClock.elapsedRealtime();
            if (!stuck) {
                bufferingSince = 0;
            } else if (bufferingSince == 0) {
                bufferingSince = now;
            } else if (now - bufferingSince >= STUCK_MS) {
                Log.w(TAG, "Stuck loading at " + player.getCurrentPosition() + " ms: asking again from there");
                bufferingSince = now;
                player.seekTo(player.getCurrentPosition());
            }
            handler.postDelayed(this, 1000);
        }
    };

    /** Back to the app, saying where the film got to. */
    private void done() {
        if (finishing) return;
        finishing = true;
        handler.removeCallbacks(watchdog);
        Intent result = new Intent();
        if (player != null) {
            long duration = player.getDuration();
            result.putExtra(RESULT_POSITION_MS, Math.max(0, player.getCurrentPosition()));
            result.putExtra(RESULT_DURATION_MS, duration == C.TIME_UNSET ? 0 : duration);
        }
        result.putExtra(RESULT_ENDED, ended);
        if (error != null) result.putExtra(RESULT_ERROR, started ? "stopped: " + error : error);
        setResult(RESULT_OK, result);
        finish();
    }

    /**
     * With the controls away, ← → jump 10 s and OK plays/pauses — then the
     * controls come up on the time bar, where ← → go on scrubbing 10 s at a time.
     */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        // OK on the time bar plays/pauses too (it would do nothing there)
        if (player != null && event.getAction() == KeyEvent.ACTION_DOWN && view.isControllerFullyVisible() && isOk(event.getKeyCode())) {
            View focused = getCurrentFocus();
            if (focused != null && focused.getId() == androidx.media3.ui.R.id.exo_progress) {
                if (player.isPlaying()) player.pause();
                else player.play();
                view.showController();
                return true;
            }
        }
        if (player != null && event.getAction() == KeyEvent.ACTION_DOWN && !view.isControllerFullyVisible()) {
            int key = event.getKeyCode();
            if (key == KeyEvent.KEYCODE_DPAD_LEFT || key == KeyEvent.KEYCODE_DPAD_RIGHT) {
                if (key == KeyEvent.KEYCODE_DPAD_LEFT) player.seekBack();
                else player.seekForward();
                showControlsOn(androidx.media3.ui.R.id.exo_progress);
                return true;
            }
            if (isOk(key)) {
                if (player.isPlaying()) player.pause();
                else player.play();
                showControlsOn(androidx.media3.ui.R.id.exo_play_pause);
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private static boolean isOk(int key) {
        return key == KeyEvent.KEYCODE_DPAD_CENTER || key == KeyEvent.KEYCODE_ENTER || key == KeyEvent.KEYCODE_NUMPAD_ENTER;
    }

    private void showControlsOn(int id) {
        view.showController();
        View target = view.findViewById(id);
        if (target != null) target.post(target::requestFocus);
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (player != null && !isFinishing()) player.pause();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        handler.removeCallbacks(watchdog);
        if (player != null) {
            player.removeListener(listener);
            player.release();
            player = null;
        }
    }
}
