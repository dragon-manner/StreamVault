package site.streamvault.app;

import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.TextUtils;
import android.text.format.DateFormat;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.SeekParameters;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.CaptionStyleCompat;
import androidx.media3.ui.DefaultTrackNameProvider;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.SubtitleView;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;

/**
 * Premium on a TV, played by Android's own player (ExoPlayer) instead of the
 * web view (phones and tablets keep StreamVault's own player: the user wants
 * that one there). The picture goes straight to the screen's video layer,
 * decoded by the chip (HEVC included), and every sound a film carries plays:
 * the device's own decoder where it has one, else FFmpeg's
 * (media3-ffmpeg-decoder: Dolby Digital/Plus, TrueHD, DTS). The web view
 * decodes none of those, so a Dolby file there meant Real-Debrid's
 * conversion of the whole film — minutes before the first frame.
 * app/src/native/nativePlayer.ts starts it; SvNativePlugin.playNative.
 *
 * The first link is usually the app's own relay (RdStreamServer), opened
 * on the title's page ahead of Play — so the start comes from memory — and
 * holding minutes of the film, and 24 MB behind it (a jump back is local);
 * then the nearest Real-Debrid server, then the link it gave; then
 * Real-Debrid's conversion (H.264 + AAC) when the file's picture is one this
 * device can't decode. If nothing plays it reports an error and the app's
 * own player takes over.
 *
 * The controls are StreamVault's, made for a remote (not ExoPlayer's
 * stock ones, which were made for touch):
 *   - OK plays/pauses; ← → jump — each press adds 10 s (held: 30 s, then
 *     60 s steps) and the bar shows where it will land; the jump is made
 *     once, when the presses stop, so ten presses are one seek, not ten;
 *   - ↓ from the bar goes to the buttons: play/pause, back/ahead 10 s,
 *     Audio, Subtitles, Next episode; ↑ back to the bar;
 *   - Back closes a menu, then the controls, then the player.
 * Every move ticks (NavSounds), like any TV app. Seeks land on the nearest
 * keyframe within a few seconds (SeekParameters) rather than decoding up to
 * the exact frame, which is what made a jump take seconds on a TV's chip.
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
    static final String EXTRA_HAS_NEXT = "hasNext";

    static final String RESULT_POSITION_MS = "positionMs";
    static final String RESULT_DURATION_MS = "durationMs";
    static final String RESULT_ENDED = "ended";
    static final String RESULT_ERROR = "error";

    private static final int ACCENT = 0xFF0A84FF;
    private static final long STEP_MS = 10_000;
    /** The presses have stopped this long: the jump is made. */
    private static final long SCRUB_COMMIT_MS = 750;
    /** The controls go away this long after the last press, while the film plays. */
    private static final long HIDE_AFTER_MS = 5_000;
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
    /** When the last jump was asked for (for the log: how long a jump takes to play again). */
    private long jumpedAt = 0;

    // The controls
    private FrameLayout root;
    private View topBar;
    private View bottomBar;
    private TextView endsAt;
    private SeekBarView seekBar;
    private TextView elapsed;
    private TextView total;
    private TextView playPause;
    private TextView audioButton;
    private TextView subtitlesButton;
    private LinearLayout buttons;
    private ProgressBar spinner;
    private FrameLayout panel;
    private LinearLayout panelList;
    private TextView panelTitle;
    private View panelOpener;
    private boolean controlsShown = false;
    private boolean hasNext = false;
    /** Where a jump being chosen lands, or -1. */
    private long scrubTarget = -1;
    /** The key whose release is ours (its press was handled here, so the release mustn't click what got the focus). */
    private int swallowUp = -1;
    /** The last arrow pressed and when: a focus move right after it ticks. */
    private int lastArrow = -1;
    private long lastArrowAt = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        openedAt = SystemClock.elapsedRealtime();
        Intent intent = getIntent();
        String[] given = intent.getStringArrayExtra(EXTRA_URLS);
        if (given != null) urls = given;
        convertedUrl = intent.getStringExtra(EXTRA_CONVERTED_URL);
        hasNext = intent.getBooleanExtra(EXTRA_HAS_NEXT, false);
        tv = MainActivity.isTv(this);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        WindowInsetsControllerCompat insets = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        insets.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        insets.hide(WindowInsetsCompat.Type.systemBars());

        buildViews(intent.getStringExtra(EXTRA_TITLE), intent.getStringExtra(EXTRA_SUBTITLE));

        // Start once 1 s is in (from the relay's memory, at once) — after a jump too; keep 30-120 s within
        // MAX_BUFFER_BYTES. The buffer lives on the app's heap, shared with the relay's.
        int bufferBytes = (int) Math.min(MAX_BUFFER_BYTES, Runtime.getRuntime().maxMemory() / 4);
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(30_000, 120_000, 1_000, 2_000)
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
            .setSeekBackIncrementMs(STEP_MS)
            .setSeekForwardIncrementMs(STEP_MS)
            .setAudioAttributes(movie, true)
            .setHandleAudioBecomingNoisy(true)
            .build();
        // A jump lands on the nearest keyframe up to 4 s before (1 s after) where it was aimed: no decoding
        // seconds of frames to reach the exact one, which is what a TV's chip took its time over
        player.setSeekParameters(new SeekParameters(4_000_000L, 1_000_000L));
        String audioLang = intent.getStringExtra(EXTRA_AUDIO_LANG);
        if (!TextUtils.isEmpty(audioLang)) {
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setPreferredAudioLanguage(audioLang).build());
        }
        player.addListener(listener);
        player.addAnalyticsListener(decoders);
        view.setPlayer(player);

        if (urls.length == 0 && TextUtils.isEmpty(convertedUrl)) {
            error = "nothing to play";
            done();
            return;
        }
        if (urls.length == 0) onConverted = true;
        load(intent.getLongExtra(EXTRA_START_MS, 0));
        handler.postDelayed(watchdog, 1000);
        // Until the first frame: the title and the spinner
        topBar.setVisibility(View.VISIBLE);
        spinner.setVisibility(View.VISIBLE);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                onBack();
            }
        });
    }

    // ── The controls ──────────────────────────────────────────────────────

    private void buildViews(String title, String subtitle) {
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.setFocusable(true);
        root.setSoundEffectsEnabled(false);
        root.setOnClickListener(v -> {
            // Touch (a TV with a touch screen, a phone in a pinch): a tap shows or hides them
            if (controlsShown) hideControls();
            else showControls(playPause);
        });

        view = new PlayerView(this);
        view.setUseController(false);
        view.setKeepScreenOn(true);
        view.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        view.setShutterBackgroundColor(Color.BLACK);
        view.setFocusable(false);
        SubtitleView subs = view.getSubtitleView();
        if (subs != null) {
            // Read from across the room: bold white with a dark edge, a size that doesn't follow the file's
            subs.setStyle(new CaptionStyleCompat(Color.WHITE, Color.TRANSPARENT, Color.TRANSPARENT,
                CaptionStyleCompat.EDGE_TYPE_OUTLINE, Color.BLACK, Typeface.DEFAULT_BOLD));
            subs.setApplyEmbeddedFontSizes(false);
            subs.setFractionalTextSize(SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * 1.1f);
            subs.setBottomPaddingFraction(0.07f);
        }
        root.addView(view, match());

        int side = tv ? dp(48) : dp(20);

        // Top: the title, and when the film will end
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.TOP);
        top.setPadding(side, dp(28), side, dp(48));
        top.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { 0xD9000000, 0x00000000 }));
        LinearLayout titles = new LinearLayout(this);
        titles.setOrientation(LinearLayout.VERTICAL);
        titles.addView(text(title == null ? "" : title, 24, Color.WHITE, true));
        if (!TextUtils.isEmpty(subtitle)) titles.addView(text(subtitle, 16, 0xB3FFFFFF, false));
        top.addView(titles, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        endsAt = text("", 15, 0xB3FFFFFF, false);
        top.addView(endsAt);
        topBar = top;
        topBar.setVisibility(View.GONE);
        root.addView(topBar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

        // Bottom: the time bar, the times, the buttons
        LinearLayout bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.VERTICAL);
        bottom.setPadding(side, dp(64), side, dp(28));
        bottom.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[] { 0xE6000000, 0x99000000, 0x00000000 }));
        seekBar = new SeekBarView(this, ACCENT);
        seekBar.setOnFocusChangeListener((v, has) -> v.invalidate());
        bottom.addView(seekBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout times = new LinearLayout(this);
        times.setOrientation(LinearLayout.HORIZONTAL);
        elapsed = text("0:00", 15, Color.WHITE, true);
        total = text("", 15, 0xB3FFFFFF, false);
        times.addView(elapsed, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        times.addView(total);
        bottom.addView(times);

        buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setGravity(Gravity.CENTER_VERTICAL);
        buttons.setPadding(0, dp(14), 0, 0);
        buttons.setClipChildren(false);
        buttons.setClipToPadding(false);
        playPause = button(androidx.media3.ui.R.drawable.exo_icon_pause, null, "Pause", v -> togglePlay());
        buttons.addView(playPause);
        buttons.addView(button(androidx.media3.ui.R.drawable.exo_icon_rewind, "10", "Back 10 seconds", v -> jumpBy(-STEP_MS)));
        buttons.addView(button(androidx.media3.ui.R.drawable.exo_icon_fastforward, "10", "Ahead 10 seconds", v -> jumpBy(STEP_MS)));
        audioButton = button(androidx.media3.ui.R.drawable.exo_ic_audiotrack, "Audio", "Audio", v -> openPanel(C.TRACK_TYPE_AUDIO, v));
        buttons.addView(audioButton);
        subtitlesButton = button(androidx.media3.ui.R.drawable.exo_ic_subtitle_off, "Subtitles", "Subtitles", v -> openPanel(C.TRACK_TYPE_TEXT, v));
        buttons.addView(subtitlesButton);
        if (hasNext) {
            buttons.addView(button(androidx.media3.ui.R.drawable.exo_icon_next, "Next episode", "Next episode", v -> playNext()));
        }
        bottom.addView(buttons);
        bottom.setClipChildren(false);
        bottomBar = bottom;
        bottomBar.setVisibility(View.GONE);
        root.addView(bottomBar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        spinner.setIndeterminateTintList(ColorStateList.valueOf(Color.WHITE));
        spinner.setVisibility(View.GONE);
        root.addView(spinner, new FrameLayout.LayoutParams(dp(56), dp(56), Gravity.CENTER));

        // The audio / subtitles menu, on the right
        panel = new FrameLayout(this);
        panel.setBackground(new GradientDrawable(GradientDrawable.Orientation.RIGHT_LEFT, new int[] { 0xF2101014, 0xE6101014 }));
        panel.setVisibility(View.GONE);
        LinearLayout panelBody = new LinearLayout(this);
        panelBody.setOrientation(LinearLayout.VERTICAL);
        panelBody.setPadding(dp(28), dp(36), dp(28), dp(24));
        panelTitle = text("", 22, Color.WHITE, true);
        panelTitle.setPadding(dp(12), 0, 0, dp(16));
        panelBody.addView(panelTitle);
        ScrollView scroll = new ScrollView(this);
        scroll.setFocusable(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setClipToPadding(false);
        panelList = new LinearLayout(this);
        panelList.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(panelList);
        panelBody.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        panel.addView(panelBody, match());
        root.addView(panel, new FrameLayout.LayoutParams(dp(400), ViewGroup.LayoutParams.MATCH_PARENT, Gravity.END));

        setContentView(root);
        root.requestFocus();
        // A move made with the arrows ticks (the system's own sound doesn't play for this app's views)
        root.getViewTreeObserver().addOnGlobalFocusChangeListener((oldFocus, newFocus) -> {
            if (newFocus != null && oldFocus != null && lastArrow >= 0 && SystemClock.uptimeMillis() - lastArrowAt < 300) {
                NavSounds.play(this, lastArrow);
                lastArrow = -1;
            }
        });
    }

    private FrameLayout.LayoutParams match() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private TextView text(String value, int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextColor(color);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setSingleLine(true);
        t.setEllipsize(TextUtils.TruncateAt.END);
        return t;
    }

    /** A pill: white with dark ink when the remote is on it, glass when not; it grows a little on focus. */
    private TextView button(int icon, String label, String description, View.OnClickListener onClick) {
        TextView b = new TextView(this);
        b.setText(label == null ? "" : label);
        b.setContentDescription(description);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setSingleLine(true);
        b.setGravity(Gravity.CENTER);
        b.setFocusable(true);
        b.setClickable(true);
        b.setSoundEffectsEnabled(false);
        ColorStateList ink = new ColorStateList(
            new int[][] { new int[] { android.R.attr.state_focused }, new int[] {} },
            new int[] { 0xFF0B0B0F, Color.WHITE });
        b.setTextColor(ink);
        if (icon != 0) {
            b.setCompoundDrawablesRelativeWithIntrinsicBounds(icon, 0, 0, 0);
            b.setCompoundDrawableTintList(ink);
            b.setCompoundDrawablePadding(label == null ? 0 : dp(6));
        }
        StateListDrawable bg = new StateListDrawable();
        bg.addState(new int[] { android.R.attr.state_focused }, pill(Color.WHITE));
        bg.addState(new int[] {}, pill(0x33FFFFFF));
        b.setBackground(bg);
        int padX = label == null ? dp(12) : dp(18);
        b.setPadding(padX, 0, padX, 0);
        b.setMinWidth(dp(48));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48));
        lp.setMarginEnd(dp(12));
        b.setLayoutParams(lp);
        b.setOnFocusChangeListener((v, has) -> v.animate().scaleX(has ? 1.08f : 1f).scaleY(has ? 1.08f : 1f).setDuration(120).start());
        b.setOnClickListener(v -> {
            NavSounds.play(this, NavSounds.SELECT);
            onClick.onClick(v);
        });
        return b;
    }

    private GradientDrawable pill(int color) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(24));
        return d;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void showControls(View focus) {
        boolean wasShown = controlsShown;
        controlsShown = true;
        topBar.setVisibility(View.VISIBLE);
        bottomBar.setVisibility(View.VISIBLE);
        SubtitleView subs = view.getSubtitleView();
        if (subs != null) subs.setBottomPaddingFraction(0.3f);
        if (focus != null && (!wasShown || getCurrentFocus() == null || getCurrentFocus() == root)) focus.requestFocus();
        updateProgress();
        handler.removeCallbacks(progressTick);
        handler.post(progressTick);
        scheduleHide();
    }

    private void hideControls() {
        controlsShown = false;
        cancelScrub();
        closePanel();
        bottomBar.setVisibility(View.GONE);
        if (started) topBar.setVisibility(View.GONE);
        SubtitleView subs = view.getSubtitleView();
        if (subs != null) subs.setBottomPaddingFraction(0.07f);
        handler.removeCallbacks(hideRunnable);
        handler.removeCallbacks(progressTick);
        root.requestFocus();
    }

    private final Runnable hideRunnable = () -> {
        if (player != null && player.isPlaying() && scrubTarget < 0 && panel.getVisibility() != View.VISIBLE) hideControls();
        else scheduleHide();
    };

    private void scheduleHide() {
        handler.removeCallbacks(hideRunnable);
        if (controlsShown) handler.postDelayed(hideRunnable, HIDE_AFTER_MS);
    }

    private final Runnable progressTick = new Runnable() {
        @Override
        public void run() {
            if (!controlsShown || player == null) return;
            updateProgress();
            handler.postDelayed(this, 500);
        }
    };

    private void updateProgress() {
        if (player == null) return;
        long duration = player.getDuration();
        long known = duration == C.TIME_UNSET ? 0 : duration;
        long position = Math.max(0, player.getCurrentPosition());
        seekBar.update(position, player.getBufferedPosition(), known);
        elapsed.setText(SeekBarView.formatTime(scrubTarget >= 0 ? scrubTarget : position));
        total.setText(known > 0 ? SeekBarView.formatTime(known) : "");
        if (known > 0) {
            long endAt = System.currentTimeMillis() + (long) ((known - position) / Math.max(0.25f, player.getPlaybackParameters().speed));
            endsAt.setText("Ends at " + DateFormat.getTimeFormat(this).format(new Date(endAt)));
        }
        boolean playing = player.getPlayWhenReady();
        playPause.setCompoundDrawablesRelativeWithIntrinsicBounds(playing ? androidx.media3.ui.R.drawable.exo_icon_pause : androidx.media3.ui.R.drawable.exo_icon_play, 0, 0, 0);
        playPause.setContentDescription(playing ? "Pause" : "Play");
    }

    private void togglePlay() {
        if (player == null) return;
        if (player.getPlaybackState() == Player.STATE_ENDED) player.seekTo(0);
        player.setPlayWhenReady(!player.getPlayWhenReady());
        updateProgress();
        scheduleHide();
    }

    /** One press of ← or →: the jump grows, and is made once the presses stop. */
    private void scrub(int direction, KeyEvent event) {
        if (player == null) return;
        int repeat = event == null ? 0 : event.getRepeatCount();
        // Taps: 10 s each. Held: 10 s, then 30 s, then a minute a step
        long step = repeat < 10 ? STEP_MS : repeat < 25 ? 30_000 : 60_000;
        long duration = player.getDuration();
        long base = scrubTarget >= 0 ? scrubTarget : Math.max(0, player.getCurrentPosition());
        long target = Math.max(0, base + direction * step);
        if (duration != C.TIME_UNSET && duration > 0) target = Math.min(target, Math.max(0, duration - 1_000));
        scrubTarget = target;
        seekBar.setTarget(target);
        elapsed.setText(SeekBarView.formatTime(target));
        NavSounds.play(this, direction > 0 ? NavSounds.RIGHT : NavSounds.LEFT);
        handler.removeCallbacks(commitScrub);
        handler.postDelayed(commitScrub, SCRUB_COMMIT_MS);
        handler.removeCallbacks(hideRunnable);
    }

    private final Runnable commitScrub = () -> {
        if (player == null || scrubTarget < 0) return;
        long target = scrubTarget;
        scrubTarget = -1;
        seekBar.setTarget(-1);
        Log.i(TAG, "Jump to " + target + " ms");
        jumpedAt = SystemClock.elapsedRealtime();
        player.seekTo(target);
        updateProgress();
        scheduleHide();
    };

    private void cancelScrub() {
        handler.removeCallbacks(commitScrub);
        scrubTarget = -1;
        if (seekBar != null) seekBar.setTarget(-1);
    }

    /** The −10 / +10 buttons: at once (one press, one jump). */
    private void jumpBy(long ms) {
        if (player == null) return;
        long duration = player.getDuration();
        long target = Math.max(0, player.getCurrentPosition() + ms);
        if (duration != C.TIME_UNSET && duration > 0) target = Math.min(target, Math.max(0, duration - 1_000));
        jumpedAt = SystemClock.elapsedRealtime();
        player.seekTo(target);
        updateProgress();
        scheduleHide();
    }

    private void playNext() {
        ended = true;
        done();
    }

    // ── Audio and subtitles ───────────────────────────────────────────────

    private void openPanel(int type, View opener) {
        if (player == null) return;
        panelOpener = opener;
        panelList.removeAllViews();
        panelTitle.setText(type == C.TRACK_TYPE_AUDIO ? "Audio" : "Subtitles");
        DefaultTrackNameProvider names = new DefaultTrackNameProvider(getResources());
        Tracks tracks = player.getCurrentTracks();
        TrackSelectionParameters params = player.getTrackSelectionParameters();
        boolean textOff = type == C.TRACK_TYPE_TEXT && params.disabledTrackTypes.contains(C.TRACK_TYPE_TEXT);
        List<TextView> rows = new ArrayList<>();
        TextView selectedRow = null;
        if (type == C.TRACK_TYPE_TEXT) {
            boolean anySelected = false;
            for (Tracks.Group g : tracks.getGroups()) if (g.getType() == C.TRACK_TYPE_TEXT && g.isSelected()) anySelected = true;
            TextView off = panelRow("Off", textOff || !anySelected, true, v -> {
                player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                    .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build());
                closePanel();
            });
            rows.add(off);
            if (textOff || !anySelected) selectedRow = off;
        }
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != type) continue;
            for (int i = 0; i < group.length; i++) {
                Format format = group.getTrackFormat(i);
                boolean selected = group.isTrackSelected(i) && !textOff;
                boolean playable = group.isTrackSupported(i, true);
                String name = names.getTrackName(format);
                if (format.codecs != null || format.sampleMimeType != null) {
                    String codec = codecName(format);
                    if (codec != null && !name.contains(codec)) name += " · " + codec;
                }
                if (!playable) name += " (can't play here)";
                final int index = i;
                TextView row = panelRow(name, selected, playable, v -> {
                    player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                        .setTrackTypeDisabled(type, false)
                        .setOverrideForType(new TrackSelectionOverride(group.getMediaTrackGroup(), index)).build());
                    closePanel();
                });
                rows.add(row);
                if (selected) selectedRow = row;
            }
        }
        if (rows.isEmpty() || (type == C.TRACK_TYPE_TEXT && rows.size() == 1)) {
            TextView none = text(type == C.TRACK_TYPE_AUDIO ? "This file has one sound track." : "This file carries no subtitles. Choose them on the title's page before Play.", 16, 0xB3FFFFFF, false);
            none.setSingleLine(false);
            none.setPadding(dp(12), dp(8), dp(12), dp(8));
            panelList.addView(none);
        }
        for (TextView row : rows) panelList.addView(row);
        panel.setVisibility(View.VISIBLE);
        handler.removeCallbacks(hideRunnable);
        View focus = selectedRow != null ? selectedRow : (rows.isEmpty() ? null : rows.get(0));
        if (focus != null) focus.requestFocus();
        else panel.requestFocus();
    }

    private static String codecName(Format format) {
        String mime = format.sampleMimeType;
        if (mime == null) return null;
        switch (mime) {
            case MimeTypes.AUDIO_AC3: return "Dolby Digital";
            case MimeTypes.AUDIO_E_AC3:
            case MimeTypes.AUDIO_E_AC3_JOC: return "Dolby Digital Plus";
            case MimeTypes.AUDIO_TRUEHD: return "Dolby TrueHD";
            case MimeTypes.AUDIO_DTS:
            case MimeTypes.AUDIO_DTS_HD:
            case MimeTypes.AUDIO_DTS_EXPRESS: return "DTS";
            case MimeTypes.AUDIO_AAC: return "AAC";
            case MimeTypes.AUDIO_OPUS: return "Opus";
            case MimeTypes.AUDIO_FLAC: return "FLAC";
            case MimeTypes.TEXT_SSA: return "styled";
            case MimeTypes.APPLICATION_PGS: return "image";
            default: return null;
        }
    }

    private TextView panelRow(String label, boolean selected, boolean enabled, View.OnClickListener onClick) {
        TextView row = text((selected ? "✓  " : "     ") + label, 17, Color.WHITE, selected);
        row.setSingleLine(false);
        row.setMaxLines(2);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinHeight(dp(48));
        row.setPadding(dp(14), dp(8), dp(14), dp(8));
        row.setFocusable(true);
        row.setClickable(enabled);
        row.setEnabled(enabled);
        row.setSoundEffectsEnabled(false);
        row.setAlpha(enabled ? 1f : 0.45f);
        ColorStateList ink = new ColorStateList(
            new int[][] { new int[] { android.R.attr.state_focused }, new int[] {} },
            new int[] { 0xFF0B0B0F, Color.WHITE });
        row.setTextColor(ink);
        StateListDrawable bg = new StateListDrawable();
        GradientDrawable on = new GradientDrawable();
        on.setColor(Color.WHITE);
        on.setCornerRadius(dp(12));
        bg.addState(new int[] { android.R.attr.state_focused }, on);
        bg.addState(new int[] {}, new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
        row.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(4);
        row.setLayoutParams(lp);
        row.setOnClickListener(v -> {
            NavSounds.play(this, NavSounds.SELECT);
            onClick.onClick(v);
        });
        return row;
    }

    private void closePanel() {
        if (panel == null || panel.getVisibility() != View.VISIBLE) return;
        panel.setVisibility(View.GONE);
        if (controlsShown && panelOpener != null) panelOpener.requestFocus();
        scheduleHide();
    }

    private void updateTrackButtons() {
        if (player == null) return;
        Tracks tracks = player.getCurrentTracks();
        DefaultTrackNameProvider names = new DefaultTrackNameProvider(getResources());
        String audio = null;
        String text = null;
        int audioCount = 0;
        for (Tracks.Group g : tracks.getGroups()) {
            for (int i = 0; i < g.length; i++) {
                if (g.getType() == C.TRACK_TYPE_AUDIO) {
                    audioCount++;
                    if (g.isTrackSelected(i)) audio = names.getTrackName(g.getTrackFormat(i));
                }
                if (g.getType() == C.TRACK_TYPE_TEXT && g.isTrackSelected(i)) text = names.getTrackName(g.getTrackFormat(i));
            }
        }
        audioButton.setText(audio == null || audioCount < 2 ? "Audio" : "Audio · " + shortName(audio));
        subtitlesButton.setText(text == null ? "Subtitles" : "Subtitles · " + shortName(text));
        subtitlesButton.setCompoundDrawablesRelativeWithIntrinsicBounds(
            text == null ? androidx.media3.ui.R.drawable.exo_ic_subtitle_off : androidx.media3.ui.R.drawable.exo_ic_subtitle_on, 0, 0, 0);
    }

    /** "English, 5.1 surround sound" → "English". */
    private static String shortName(String name) {
        int comma = name.indexOf(',');
        return comma > 0 ? name.substring(0, comma) : name;
    }

    // ── The remote ────────────────────────────────────────────────────────

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int key = event.getKeyCode();
        if (event.getAction() == KeyEvent.ACTION_UP) {
            if (swallowUp == key) {
                swallowUp = -1;
                return true;
            }
            return super.dispatchKeyEvent(event);
        }
        if (event.getAction() != KeyEvent.ACTION_DOWN || player == null || finishing) return super.dispatchKeyEvent(event);
        int arrow = arrowOf(key);
        if (arrow >= 0) {
            lastArrow = arrow;
            lastArrowAt = SystemClock.uptimeMillis();
        }
        if (onKeyPressed(key, event)) {
            swallowUp = key;
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    private boolean onKeyPressed(int key, KeyEvent event) {
        if (key == KeyEvent.KEYCODE_BACK || key == KeyEvent.KEYCODE_ESCAPE || key == KeyEvent.KEYCODE_BUTTON_B) {
            if (event.getRepeatCount() == 0) onBack();
            return true;
        }
        switch (key) {
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_HEADSETHOOK:
                togglePlay();
                showControls(seekBar);
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY:
                player.play();
                showControls(seekBar);
                return true;
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                player.pause();
                showControls(seekBar);
                return true;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
            case KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD:
                showControls(seekBar);
                scrub(1, event);
                return true;
            case KeyEvent.KEYCODE_MEDIA_REWIND:
            case KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD:
                showControls(seekBar);
                scrub(-1, event);
                return true;
            case KeyEvent.KEYCODE_MEDIA_NEXT:
                if (hasNext) playNext();
                return true;
            case KeyEvent.KEYCODE_MEDIA_STOP:
                done();
                return true;
            default:
                break;
        }
        boolean ok = isOk(key);
        int arrow = arrowOf(key);
        if (!ok && arrow < 0) return false;

        // A menu is open: the arrows move in it (Android's focus), OK chooses
        if (panel.getVisibility() == View.VISIBLE) {
            View focused = getCurrentFocus();
            if (focused == null || !isInside(focused, panel)) {
                View first = panelList.getChildCount() > 0 ? panelList.getChildAt(0) : null;
                if (first != null) first.requestFocus();
                return true;
            }
            // Not out of the menu sideways
            return arrow == NavSounds.LEFT || arrow == NavSounds.RIGHT;
        }

        if (!controlsShown) {
            if (ok) {
                togglePlay();
                NavSounds.play(this, NavSounds.SELECT);
                showControls(seekBar);
                return true;
            }
            // ↓ goes straight to the buttons (Audio, Subtitles, ...); ↑ ← → to the time bar
            showControls(arrow == NavSounds.DOWN ? playPause : seekBar);
            if (arrow == NavSounds.LEFT || arrow == NavSounds.RIGHT) scrub(arrow == NavSounds.RIGHT ? 1 : -1, event);
            else NavSounds.play(this, arrow);
            return true;
        }

        scheduleHide();
        View focused = getCurrentFocus();
        if (focused == seekBar) {
            if (arrow == NavSounds.LEFT || arrow == NavSounds.RIGHT) {
                scrub(arrow == NavSounds.RIGHT ? 1 : -1, event);
                return true;
            }
            if (ok) {
                NavSounds.play(this, NavSounds.SELECT);
                if (scrubTarget >= 0) {
                    handler.removeCallbacks(commitScrub);
                    commitScrub.run();
                    if (!player.getPlayWhenReady()) player.play();
                } else {
                    togglePlay();
                }
                return true;
            }
            if (arrow == NavSounds.DOWN) {
                if (scrubTarget >= 0) {
                    handler.removeCallbacks(commitScrub);
                    commitScrub.run();
                }
                playPause.requestFocus();
                NavSounds.play(this, NavSounds.DOWN);
                return true;
            }
            return true; // ↑: nothing above the bar
        }
        if (focused != null && isInside(focused, buttons)) {
            if (arrow == NavSounds.UP) {
                seekBar.requestFocus();
                NavSounds.play(this, NavSounds.UP);
                return true;
            }
            if (arrow == NavSounds.DOWN) return true;
            // At the row's ends the focus stays (and nothing ticks)
            if (arrow == NavSounds.LEFT && focused == buttons.getChildAt(0)) return true;
            if (arrow == NavSounds.RIGHT && focused == buttons.getChildAt(buttons.getChildCount() - 1)) return true;
            return false; // Android moves the focus along the row; OK clicks
        }
        // The focus is nowhere useful: back on the bar
        seekBar.requestFocus();
        return true;
    }

    private static int arrowOf(int key) {
        switch (key) {
            case KeyEvent.KEYCODE_DPAD_UP: return NavSounds.UP;
            case KeyEvent.KEYCODE_DPAD_DOWN: return NavSounds.DOWN;
            case KeyEvent.KEYCODE_DPAD_LEFT: return NavSounds.LEFT;
            case KeyEvent.KEYCODE_DPAD_RIGHT: return NavSounds.RIGHT;
            default: return -1;
        }
    }

    private static boolean isOk(int key) {
        return key == KeyEvent.KEYCODE_DPAD_CENTER || key == KeyEvent.KEYCODE_ENTER || key == KeyEvent.KEYCODE_NUMPAD_ENTER || key == KeyEvent.KEYCODE_BUTTON_A;
    }

    private static boolean isInside(View child, View parent) {
        for (View v = child; v != null; v = v.getParent() instanceof View ? (View) v.getParent() : null) {
            if (v == parent) return true;
        }
        return false;
    }

    /** Back: a menu closes, then a jump being chosen, then the controls, then the player. */
    private void onBack() {
        if (panel != null && panel.getVisibility() == View.VISIBLE) {
            closePanel();
        } else if (scrubTarget >= 0) {
            cancelScrub();
            updateProgress();
            scheduleHide();
        } else if (controlsShown && started) {
            hideControls();
        } else {
            done();
        }
    }

    // ── Playing ───────────────────────────────────────────────────────────

    /** Play the current source from `positionMs`. */
    private void load(long positionMs) {
        String url = onConverted ? convertedUrl : urls[urlIndex];
        MediaItem.Builder item = new MediaItem.Builder().setUri(Uri.parse(url));
        if (onConverted) item.setMimeType(MimeTypes.APPLICATION_M3U8);
        String subsPath = getIntent().getStringExtra(EXTRA_SUBS_PATH);
        if (!TextUtils.isEmpty(subsPath) && new File(subsPath).exists()) {
            String lang = getIntent().getStringExtra(EXTRA_SUBS_LANG);
            MediaItem.SubtitleConfiguration subs = new MediaItem.SubtitleConfiguration.Builder(Uri.fromFile(new File(subsPath)))
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage(lang)
                .setLabel(TextUtils.isEmpty(lang) ? "StreamVault" : null)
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

    /** The spinner shows only for a wait you'd notice. */
    private final Runnable showSpinner = () -> {
        if (player != null && player.getPlaybackState() == Player.STATE_BUFFERING) spinner.setVisibility(View.VISIBLE);
    };

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onRenderedFirstFrame() {
            if (!started) {
                Log.i(TAG, "First frame after " + (SystemClock.elapsedRealtime() - openedAt) + " ms (link " + (onConverted ? "conversion" : (urlIndex + 1) + " of " + urls.length) + ")");
                if (!controlsShown) topBar.setVisibility(View.GONE);
            }
            started = true;
            retries = 0;
        }

        @Override
        public void onPlaybackStateChanged(int state) {
            if (state == Player.STATE_READY) {
                retries = 0;
                if (jumpedAt > 0) {
                    Log.i(TAG, "Playing again " + (SystemClock.elapsedRealtime() - jumpedAt) + " ms after the jump, at " + player.getCurrentPosition() + " ms");
                    jumpedAt = 0;
                }
            }
            handler.removeCallbacks(showSpinner);
            if (state == Player.STATE_BUFFERING) handler.postDelayed(showSpinner, started ? 250 : 0);
            else spinner.setVisibility(View.GONE);
            if (state == Player.STATE_ENDED) {
                ended = true;
                done();
            }
        }

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            if (controlsShown) {
                updateProgress();
                scheduleHide();
            }
        }

        @Override
        public void onTracksChanged(@NonNull Tracks tracks) {
            updateTrackButtons();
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
        handler.removeCallbacksAndMessages(null);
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

    @Override
    protected void onStop() {
        super.onStop();
        if (player != null && !isFinishing()) player.pause();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        handler.removeCallbacksAndMessages(null);
        if (player != null) {
            player.removeListener(listener);
            player.release();
            player = null;
        }
    }
}
