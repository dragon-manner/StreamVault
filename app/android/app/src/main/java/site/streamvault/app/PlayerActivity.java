package site.streamvault.app;

import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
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
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ColorInfo;
import androidx.media3.common.Effect;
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
import androidx.media3.effect.SingleColorLut;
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

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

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
 * The controls are StreamVault's, made for a remote (not ExoPlayer's stock
 * ones, which were made for touch), with Netflix's player features:
 *   - OK plays/pauses; ← → jump — each press adds 10 s (held: 30 s, then
 *     60 s steps), shown in a badge on that side of the film (and on the bar,
 *     when it's up); the jump is made once, when the presses stop, so ten
 *     presses are one seek, not ten;
 *   - ↓ brings the buttons: play/pause, Episodes, Next episode, Audio,
 *     Subtitles, Quality (the other copies: 4K, 1080p, 720p...) and Settings
 *     (speed, brightness, picture size, subtitle size and style, skip intros
 *     automatically, playback info); ↑ the time bar;
 *   - Skip Intro / Skip Recap while they play (OK takes it), the next
 *     episode offered with a countdown as the credits start, "Are you still
 *     watching?" after three episodes played on by themselves, and the
 *     paused film's "You're watching" screen (times: lib/skipSegments);
 *   - Back closes a menu, then the controls, then the player.
 * OK clicks (NavSounds); moves are silent. Seeks land on the nearest
 * keyframe within a few seconds (SeekParameters) rather than decoding up to
 * the exact frame, which is what made a jump take seconds on a TV's chip.
 *
 * Brightness: dimmer is a dark layer over the picture alone (free). Brighter
 * is a gamma lift on the GPU (media3-effect), which needs the player built
 * with an effects pipeline, so the first step past 100% rebuilds it where the
 * film is (from the relay's memory, the last frame kept on screen); later
 * steps are instant. Only for a copy up to 1080p and not HDR: a 4K picture's
 * extra GPU copies would take the memory a TV needs to keep playing.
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
    /** The other copies to switch to (JSON: [{id, label, tags, size}]), and the one playing. */
    static final String EXTRA_SOURCES = "sources";
    static final String EXTRA_ACTIVE_SOURCE = "activeSource";
    /** The season's episodes (JSON: [{season, episode, name, runtime}]), and which one this is. */
    static final String EXTRA_EPISODES = "episodes";
    static final String EXTRA_SEASON = "season";
    static final String EXTRA_EPISODE = "episode";
    /** Intro, recap, credits and preview times (JSON, seconds: {intro: [{start, end}], ...}). */
    static final String EXTRA_SEGMENTS = "segments";
    static final String EXTRA_NEXT_LABEL = "nextLabel";
    static final String EXTRA_OVERVIEW = "overview";

    static final String RESULT_POSITION_MS = "positionMs";
    static final String RESULT_DURATION_MS = "durationMs";
    static final String RESULT_ENDED = "ended";
    static final String RESULT_ERROR = "error";
    /** The viewer picked another copy in Quality: the app starts it where the film was. */
    static final String RESULT_SWITCH_TO = "switchTo";
    /** The viewer picked an episode in Episodes. */
    static final String RESULT_PLAY_SEASON = "playSeason";
    static final String RESULT_PLAY_EPISODE = "playEpisode";

    private static final int ACCENT = 0xFF0A84FF;
    private static final int INK = 0xFF0B0B0F;
    private static final int MUTED = 0xB3FFFFFF;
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
    /** Reading through the relay, which holds minutes ahead itself. */
    private static final int RELAYED_BUFFER_BYTES = 48 * 1024 * 1024;
    /** Paused this long with no key pressed: "You're watching". */
    private static final long PAUSE_INFO_AFTER_MS = 12_000;
    private static final int UP_NEXT_SECONDS = 10;
    /** Episodes played on by themselves in a row, nobody pressing anything, before "Are you still watching?". */
    private static final int STILL_WATCHING_AFTER = 3;
    /** A brighter picture that fails this soon after it's switched on is taken back. */
    private static final long BOOST_TRIAL_MS = 15_000;
    /** The skip offer goes this close to the segment's end. */
    private static final long SKIP_MIN_LEFT_MS = 2_000;

    private static final float[] SPEEDS = { 0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f };
    private static final String[] RESIZE_NAMES = { "Fit", "Fill screen", "Stretch" };
    private static final int[] RESIZE_MODES = {
        AspectRatioFrameLayout.RESIZE_MODE_FIT, AspectRatioFrameLayout.RESIZE_MODE_ZOOM, AspectRatioFrameLayout.RESIZE_MODE_FILL };
    private static final String[] SUB_SIZE_NAMES = { "Small", "Medium", "Large", "Extra large" };
    private static final float[] SUB_SIZES = { 0.85f, 1.1f, 1.35f, 1.65f };
    private static final String[] SUB_STYLE_NAMES = { "Outline", "Box", "Yellow" };
    private static final float BRIGHTNESS_MIN = 0.3f;
    private static final float BRIGHTNESS_MAX = 1.5f;
    private static final float BRIGHTNESS_STEP = 0.1f;

    /** This app session's choices: the next episode keeps them, tomorrow's launch doesn't. */
    private static float sessionBrightness = 1f;
    private static float sessionSpeed = 1f;
    /** Episodes that played on by themselves since a key was last pressed (across players: one per episode). */
    private static int autoAdvanceStreak = 0;

    private static final int PANEL_AUDIO = 1;
    private static final int PANEL_SUBTITLES = 2;
    private static final int PANEL_QUALITY = 3;
    private static final int PANEL_EPISODES = 4;
    private static final int PANEL_SETTINGS = 5;
    private static final int PANEL_INFO = 6;

    private static final class Segment {
        final String kind;
        final long startMs;
        /** -1: to the end of the file. */
        final long endMs;

        Segment(String kind, long startMs, long endMs) {
            this.kind = kind;
            this.startMs = startMs;
            this.endMs = endMs;
        }
    }

    private static final class Source {
        final String id;
        final String label;
        final String detail;
        final boolean hdr;

        Source(String id, String label, String detail, boolean hdr) {
            this.id = id;
            this.label = label;
            this.detail = detail;
            this.hdr = hdr;
        }
    }

    private static final class Episode {
        final int season;
        final int number;
        final String name;
        final int runtime;

        Episode(int season, int number, String name, int runtime) {
            this.season = season;
            this.number = number;
            this.name = name;
            this.runtime = runtime;
        }
    }

    /** A settings row the remote's ← → change in place. */
    private interface Adjust {
        void by(int step);
    }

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
    private SharedPreferences prefs;

    // What the app passed along
    private String title = "";
    private String subtitleLine = "";
    private String overview = "";
    private String nextLabel = null;
    private final List<Source> sources = new ArrayList<>();
    private String activeSourceId = null;
    private final List<Episode> episodes = new ArrayList<>();
    private int season = 0;
    private int episode = 0;
    private final List<Segment> segments = new ArrayList<>();

    // The answer
    private String switchTo = null;
    private int pickedSeason = -1;
    private int pickedEpisode = -1;

    // The controls
    private FrameLayout root;
    private View topBar;
    private View bottomBar;
    private TextView clock;
    private TextView endsAt;
    private SeekBarView seekBar;
    private TextView elapsed;
    private TextView remaining;
    private TextView playPause;
    private TextView audioButton;
    private TextView subtitlesButton;
    private TextView qualityButton;
    private LinearLayout buttons;
    private ProgressBar spinner;
    /** The jump being chosen, Netflix-style: a round badge on the side it goes. */
    private View backBadge;
    private View aheadBadge;
    private TextView backBadgeText;
    private TextView aheadBadgeText;
    private FrameLayout panel;
    private LinearLayout panelList;
    private TextView panelTitle;
    private View panelOpener;
    private int panelKind = 0;
    /** Skip Intro / Skip Recap, over the bottom right of the film. */
    private TextView skipButton;
    private Segment skipFor = null;
    private final Set<Long> autoSkipped = new HashSet<>();
    /** Up next: the countdown to the next episode as the credits start. */
    private View upNextCard;
    private TextView upNextCount;
    private TextView upNextPlay;
    private int upNextLeft = -1;
    private boolean creditsDismissed = false;
    private View stillWatching;
    private TextView stillContinue;
    private View pauseInfo;
    private TextView toast;
    /** Dims the picture (not the subtitles) below 100% brightness. */
    private View dim;
    private boolean controlsShown = false;
    private boolean hasNext = false;
    /** Where a jump being chosen lands, or -1. */
    private long scrubTarget = -1;
    /** Where the film was when the jump began: the badge shows how far from there. */
    private long scrubFrom = 0;
    /** The key whose release is ours (its press was handled here, so the release mustn't click what got the focus). */
    private int swallowUp = -1;
    private long lastKeyAt = 0;

    // Brighter: the player rebuilt with an effects pipeline (see the class comment)
    private boolean boostOn = false;
    private boolean boostFailed = false;
    private long boostSince = 0;

    // Playback info
    private String videoDecoder = null;
    private String audioDecoder = null;
    private int droppedFrames = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        openedAt = SystemClock.elapsedRealtime();
        lastKeyAt = openedAt;
        prefs = getSharedPreferences("sv-player", MODE_PRIVATE);
        Intent intent = getIntent();
        String[] given = intent.getStringArrayExtra(EXTRA_URLS);
        if (given != null) urls = given;
        convertedUrl = intent.getStringExtra(EXTRA_CONVERTED_URL);
        hasNext = intent.getBooleanExtra(EXTRA_HAS_NEXT, false);
        title = orEmpty(intent.getStringExtra(EXTRA_TITLE));
        subtitleLine = orEmpty(intent.getStringExtra(EXTRA_SUBTITLE));
        overview = orEmpty(intent.getStringExtra(EXTRA_OVERVIEW));
        nextLabel = intent.getStringExtra(EXTRA_NEXT_LABEL);
        activeSourceId = intent.getStringExtra(EXTRA_ACTIVE_SOURCE);
        season = intent.getIntExtra(EXTRA_SEASON, 0);
        episode = intent.getIntExtra(EXTRA_EPISODE, 0);
        parseSources(intent.getStringExtra(EXTRA_SOURCES));
        parseEpisodes(intent.getStringExtra(EXTRA_EPISODES));
        parseSegments(intent.getStringExtra(EXTRA_SEGMENTS));
        tv = MainActivity.isTv(this);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        WindowInsetsControllerCompat insets = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        insets.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        insets.hide(WindowInsetsCompat.Type.systemBars());

        buildViews();

        if (urls.length == 0 && TextUtils.isEmpty(convertedUrl)) {
            error = "nothing to play";
            done();
            return;
        }
        if (urls.length == 0) onConverted = true;
        // Brighter from an earlier episode: built with the pipeline from the start, when the copy allows it
        if (sessionBrightness > 1f && boostAllowed()) boostOn = true;
        if (sessionBrightness > 1f && !boostOn) sessionBrightness = 1f;
        buildPlayer();
        applyBrightnessLayer();
        load(intent.getLongExtra(EXTRA_START_MS, 0), true);
        handler.postDelayed(watchdog, 1000);
        handler.postDelayed(segmentTick, 500);
        handler.postDelayed(pauseInfoTick, 1000);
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

    private static String orEmpty(String s) {
        return s == null ? "" : s;
    }

    // ── What the app passed along ─────────────────────────────────────────

    private void parseSources(String json) {
        if (TextUtils.isEmpty(json)) return;
        try {
            JSONArray list = new JSONArray(json);
            for (int i = 0; i < list.length(); i++) {
                JSONObject s = list.getJSONObject(i);
                String id = s.optString("id", "");
                if (id.isEmpty()) continue;
                List<String> parts = new ArrayList<>();
                boolean hdr = false;
                JSONArray tags = s.optJSONArray("tags");
                if (tags != null) {
                    for (int t = 0; t < tags.length(); t++) {
                        String tag = tags.optString(t, "");
                        if (tag.isEmpty()) continue;
                        parts.add(tag);
                        if (tag.contains("HDR") || tag.equals("DV")) hdr = true;
                    }
                }
                String size = s.optString("size", "");
                if (!size.isEmpty()) parts.add(size);
                sources.add(new Source(id, s.optString("label", "Copy"), TextUtils.join(" · ", parts), hdr));
            }
        } catch (JSONException e) {
            Log.w(TAG, "Unreadable sources", e);
        }
    }

    private void parseEpisodes(String json) {
        if (TextUtils.isEmpty(json)) return;
        try {
            JSONArray list = new JSONArray(json);
            for (int i = 0; i < list.length(); i++) {
                JSONObject e = list.getJSONObject(i);
                episodes.add(new Episode(e.optInt("season", season), e.optInt("episode", i + 1), e.optString("name", ""), e.optInt("runtime", 0)));
            }
        } catch (JSONException e) {
            Log.w(TAG, "Unreadable episodes", e);
        }
    }

    private void parseSegments(String json) {
        if (TextUtils.isEmpty(json)) return;
        try {
            JSONObject all = new JSONObject(json);
            for (String kind : new String[] { "intro", "recap", "credits", "preview" }) {
                JSONArray list = all.optJSONArray(kind);
                if (list == null) continue;
                for (int i = 0; i < list.length(); i++) {
                    JSONObject s = list.optJSONObject(i);
                    if (s == null || !s.has("start") || s.isNull("start")) continue;
                    long start = Math.round(s.getDouble("start") * 1000);
                    long end = s.has("end") && !s.isNull("end") ? Math.round(s.getDouble("end") * 1000) : -1;
                    if (start < 0 || (end >= 0 && end - start < 1000)) continue;
                    segments.add(new Segment(kind, start, end));
                }
            }
        } catch (JSONException e) {
            Log.w(TAG, "Unreadable segments", e);
        }
    }

    /** The intro or recap playing at `positionMs` with more than a moment of it left, else null. */
    @Nullable
    private Segment skipOffer(long positionMs) {
        for (String kind : new String[] { "recap", "intro" }) {
            for (Segment s : segments) {
                if (!s.kind.equals(kind) || s.endMs < 0) continue;
                if (positionMs >= s.startMs && positionMs < s.endMs - SKIP_MIN_LEFT_MS) return s;
            }
        }
        return null;
    }

    /** Where the credits start, when they're known and in this file's last quarter; else -1. */
    private long creditsAtMs(long durationMs) {
        if (durationMs <= 0) return -1;
        long at = -1;
        for (Segment s : segments) {
            if (!s.kind.equals("credits") && !s.kind.equals("preview")) continue;
            if (s.startMs >= durationMs * 3 / 4 && s.startMs < durationMs - 5_000 && (at < 0 || s.startMs < at)) at = s.startMs;
        }
        return at;
    }

    @Nullable
    private Source activeSource() {
        for (Source s : sources) if (s.id.equals(activeSourceId)) return s;
        return null;
    }

    // ── The player ────────────────────────────────────────────────────────

    private void buildPlayer() {
        // Start once 1 s is in (from the relay's memory, at once) — after a jump too. The buffer lives on the
        // app's heap, shared with the relay's — and the relay already holds minutes of the film, so through it
        // Android's player keeps only 15-40 s (≤48 MB): two full copies of a 4K film's next minutes didn't fit a
        // TV's heap. Straight from Real-Debrid it keeps 30-120 s (≤96 MB).
        boolean relayed = urls.length > 0 && urls[0].startsWith("http://127.0.0.1");
        long heap = Runtime.getRuntime().maxMemory();
        int bufferBytes = (int) (relayed ? Math.min(RELAYED_BUFFER_BYTES, heap / 8) : Math.min(MAX_BUFFER_BYTES, heap / 4));
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(relayed ? 15_000 : 30_000, relayed ? 40_000 : 120_000, 1_000, 2_000)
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
        String audioLang = getIntent().getStringExtra(EXTRA_AUDIO_LANG);
        if (!TextUtils.isEmpty(audioLang)) {
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setPreferredAudioLanguage(audioLang).build());
        }
        if (Math.abs(sessionSpeed - 1f) > 0.01f) player.setPlaybackSpeed(sessionSpeed);
        // Set before prepare, or there's no pipeline to change later (MediaCodecVideoRenderer builds it once)
        if (boostOn) player.setVideoEffects(brighterEffects(Math.max(1f, sessionBrightness)));
        player.addListener(listener);
        player.addAnalyticsListener(analytics);
        view.setPlayer(player);
    }

    private void releasePlayer() {
        if (player == null) return;
        player.removeListener(listener);
        player.removeAnalyticsListener(analytics);
        player.release();
        player = null;
    }

    /** Play the current source from `positionMs`. */
    private void load(long positionMs, boolean play) {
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
        player.setPlayWhenReady(play);
        player.prepare();
    }

    // ── The controls ──────────────────────────────────────────────────────

    private void buildViews() {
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
        view.setKeepContentOnPlayerReset(true);
        view.setResizeMode(RESIZE_MODES[clampIndex(prefs.getInt("resize", 0), RESIZE_MODES.length)]);
        view.setShutterBackgroundColor(Color.BLACK);
        view.setFocusable(false);
        root.addView(view, match());
        applySubtitleStyle();

        // Dimmer: a dark layer over the picture itself — inside the picture's frame, under the subtitles
        dim = new View(this);
        dim.setBackgroundColor(Color.BLACK);
        dim.setAlpha(0f);
        dim.setFocusable(false);
        View frame = view.findViewById(androidx.media3.ui.R.id.exo_content_frame);
        if (frame instanceof ViewGroup) ((ViewGroup) frame).addView(dim, match());
        else root.addView(dim, match());

        int side = tv ? dp(56) : dp(20);

        // Paused a while: "You're watching" — over the film, the controls away
        pauseInfo = buildPauseInfo(side);
        root.addView(pauseInfo, match());

        // Top: the title on the left; the time, and when the film will end, on the right
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.TOP);
        top.setPadding(side, dp(30), side, dp(56));
        top.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { 0xE6000000, 0x66000000, 0x00000000 }));
        LinearLayout titles = new LinearLayout(this);
        titles.setOrientation(LinearLayout.VERTICAL);
        titles.addView(text(title, 26, Color.WHITE, true));
        if (!subtitleLine.isEmpty()) {
            TextView line = text(subtitleLine, 17, MUTED, false);
            line.setPadding(0, dp(2), 0, 0);
            titles.addView(line);
        }
        top.addView(titles, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout times = new LinearLayout(this);
        times.setOrientation(LinearLayout.VERTICAL);
        times.setGravity(Gravity.END);
        clock = text("", 22, Color.WHITE, true);
        clock.setGravity(Gravity.END);
        times.addView(clock);
        endsAt = text("", 15, MUTED, false);
        endsAt.setGravity(Gravity.END);
        times.addView(endsAt);
        top.addView(times);
        topBar = top;
        topBar.setVisibility(View.GONE);
        root.addView(topBar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

        // Bottom: the time bar, the times, the buttons
        LinearLayout bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.VERTICAL);
        bottom.setPadding(side, dp(72), side, dp(30));
        bottom.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[] { 0xF0000000, 0xA6000000, 0x00000000 }));
        seekBar = new SeekBarView(this, ACCENT);
        seekBar.setOnFocusChangeListener((v, has) -> v.invalidate());
        bottom.addView(seekBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout timeRow = new LinearLayout(this);
        timeRow.setOrientation(LinearLayout.HORIZONTAL);
        elapsed = text("0:00", 16, Color.WHITE, true);
        remaining = text("", 16, MUTED, false);
        timeRow.addView(elapsed, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        timeRow.addView(remaining);
        bottom.addView(timeRow);

        buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setGravity(Gravity.CENTER_VERTICAL);
        buttons.setPadding(0, dp(16), 0, 0);
        buttons.setClipChildren(false);
        buttons.setClipToPadding(false);
        playPause = pill(androidx.media3.ui.R.drawable.exo_icon_pause, null, "Pause", v -> togglePlay());
        buttons.addView(playPause);
        if (!episodes.isEmpty()) {
            buttons.addView(pill(R.drawable.ic_player_episodes, "Episodes", "Episodes", v -> openPanel(PANEL_EPISODES, v)));
        }
        if (hasNext) {
            buttons.addView(pill(androidx.media3.ui.R.drawable.exo_icon_next, "Next episode", "Next episode", v -> playNext(false)));
        }
        audioButton = pill(androidx.media3.ui.R.drawable.exo_ic_audiotrack, "Audio", "Audio", v -> openPanel(PANEL_AUDIO, v));
        buttons.addView(audioButton);
        subtitlesButton = pill(androidx.media3.ui.R.drawable.exo_ic_subtitle_off, "Subtitles", "Subtitles", v -> openPanel(PANEL_SUBTITLES, v));
        buttons.addView(subtitlesButton);
        if (sources.size() > 1) {
            Source current = activeSource();
            qualityButton = pill(R.drawable.ic_player_quality, current != null ? current.label : "Quality", "Quality", v -> openPanel(PANEL_QUALITY, v));
            buttons.addView(qualityButton);
        }
        buttons.addView(pill(androidx.media3.ui.R.drawable.exo_ic_settings, null, "Settings", v -> openPanel(PANEL_SETTINGS, v)));
        // Scrolls with the remote's focus when the buttons are wider than the screen (long labels, a small TV)
        HorizontalScrollView buttonScroll = new HorizontalScrollView(this);
        buttonScroll.setHorizontalScrollBarEnabled(false);
        buttonScroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        buttonScroll.setClipChildren(false);
        buttonScroll.setClipToPadding(false);
        buttonScroll.setFocusable(false);
        // Room for the focused pill's grow, which the scroll would otherwise cut
        buttons.setPadding(dp(4), dp(16), dp(8), dp(4));
        buttonScroll.addView(buttons);
        LinearLayout.LayoutParams scrollLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        scrollLp.setMarginStart(-dp(4));
        bottom.addView(buttonScroll, scrollLp);
        bottom.setClipChildren(false);
        bottomBar = bottom;
        bottomBar.setVisibility(View.GONE);
        root.addView(bottomBar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        spinner.setIndeterminateTintList(ColorStateList.valueOf(Color.WHITE));
        spinner.setVisibility(View.GONE);
        root.addView(spinner, new FrameLayout.LayoutParams(dp(56), dp(56), Gravity.CENTER));

        backBadge = seekBadge(androidx.media3.ui.R.drawable.exo_icon_rewind, true);
        backBadgeText = (TextView) ((ViewGroup) backBadge).getChildAt(1);
        aheadBadge = seekBadge(androidx.media3.ui.R.drawable.exo_icon_fastforward, false);
        aheadBadgeText = (TextView) ((ViewGroup) aheadBadge).getChildAt(1);
        FrameLayout.LayoutParams backAt = new FrameLayout.LayoutParams(dp(132), dp(132), Gravity.CENTER_VERTICAL | Gravity.START);
        backAt.setMarginStart(dp(120));
        root.addView(backBadge, backAt);
        FrameLayout.LayoutParams aheadAt = new FrameLayout.LayoutParams(dp(132), dp(132), Gravity.CENTER_VERTICAL | Gravity.END);
        aheadAt.setMarginEnd(dp(120));
        root.addView(aheadBadge, aheadAt);

        // Skip Intro / Skip Recap: bottom right, above the bar when it's up
        skipButton = pill(androidx.media3.ui.R.drawable.exo_icon_next, "Skip Intro", "Skip Intro", v -> skipSegment());
        skipButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        skipButton.setVisibility(View.GONE);
        FrameLayout.LayoutParams skipAt = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52), Gravity.BOTTOM | Gravity.END);
        skipAt.setMargins(0, 0, side, dp(40));
        skipButton.setLayoutParams(skipAt);
        root.addView(skipButton);

        upNextCard = buildUpNext(side);
        root.addView(upNextCard);

        // The menus, on the right
        panel = new FrameLayout(this);
        panel.setBackground(new GradientDrawable(GradientDrawable.Orientation.RIGHT_LEFT, new int[] { 0xF5101014, 0xEB101014 }));
        panel.setVisibility(View.GONE);
        LinearLayout panelBody = new LinearLayout(this);
        panelBody.setOrientation(LinearLayout.VERTICAL);
        panelBody.setPadding(dp(28), dp(40), dp(28), dp(24));
        panelTitle = text("", 24, Color.WHITE, true);
        panelTitle.setPadding(dp(14), 0, 0, dp(18));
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
        root.addView(panel, new FrameLayout.LayoutParams(dp(440), ViewGroup.LayoutParams.MATCH_PARENT, Gravity.END));

        stillWatching = buildStillWatching();
        root.addView(stillWatching, match());

        // A short line at the top: "Skipped intro", "Brightness 120%"
        toast = text("", 17, Color.WHITE, true);
        toast.setPadding(dp(18), dp(10), dp(18), dp(10));
        GradientDrawable toastBack = new GradientDrawable();
        toastBack.setColor(0xD9000000);
        toastBack.setCornerRadius(dp(22));
        toast.setBackground(toastBack);
        toast.setVisibility(View.GONE);
        FrameLayout.LayoutParams toastAt = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        toastAt.topMargin = dp(36);
        root.addView(toast, toastAt);

        setContentView(root);
        root.requestFocus();
    }

    private View buildPauseInfo(int side) {
        LinearLayout info = new LinearLayout(this);
        info.setOrientation(LinearLayout.VERTICAL);
        info.setGravity(Gravity.CENTER_VERTICAL);
        info.setPadding(side + dp(24), 0, dp(320), 0);
        info.setBackground(new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, new int[] { 0xF2000000, 0xB3000000, 0x40000000 }));
        info.addView(text("You’re watching", 18, MUTED, false));
        TextView name = text(title, 40, Color.WHITE, true);
        name.setSingleLine(false);
        name.setMaxLines(2);
        name.setPadding(0, dp(8), 0, 0);
        info.addView(name);
        if (!subtitleLine.isEmpty()) {
            TextView line = text(subtitleLine, 20, 0xD9FFFFFF, true);
            line.setPadding(0, dp(10), 0, 0);
            info.addView(line);
        }
        if (!overview.isEmpty()) {
            TextView about = text(overview, 18, 0xBFFFFFFF, false);
            about.setSingleLine(false);
            about.setMaxLines(5);
            about.setLineSpacing(0, 1.25f);
            about.setPadding(0, dp(16), 0, 0);
            info.addView(about);
        }
        TextView paused = text("Paused", 16, 0x80FFFFFF, false);
        paused.setPadding(0, dp(24), 0, 0);
        info.addView(paused);
        info.setVisibility(View.GONE);
        info.setAlpha(0f);
        return info;
    }

    private View buildUpNext(int side) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(22), dp(18), dp(22), dp(18));
        GradientDrawable back = new GradientDrawable();
        back.setColor(0xF0141418);
        back.setCornerRadius(dp(16));
        back.setStroke(dp(1), 0x26FFFFFF);
        card.setBackground(back);
        card.addView(text("Next episode" + (TextUtils.isEmpty(nextLabel) ? "" : " · " + nextLabel), 15, MUTED, false));
        upNextCount = text("", 22, Color.WHITE, true);
        upNextCount.setPadding(0, dp(4), 0, dp(14));
        card.addView(upNextCount);
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setClipChildren(false);
        upNextPlay = pill(androidx.media3.ui.R.drawable.exo_icon_play, "Play now", "Play next episode now", v -> playNext(false));
        actions.addView(upNextPlay);
        actions.addView(pill(0, "Watch credits", "Watch credits", v -> {
            creditsDismissed = true;
            hideUpNext();
        }));
        card.addView(actions);
        card.setClipChildren(false);
        // The focused button grows past the card's padding: not cut there
        card.setClipToPadding(false);
        card.setVisibility(View.GONE);
        FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END);
        at.setMargins(0, 0, side, dp(40));
        card.setLayoutParams(at);
        return card;
    }

    private View buildStillWatching() {
        LinearLayout overlay = new LinearLayout(this);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.CENTER);
        overlay.setBackgroundColor(0xEB000000);
        TextView question = text("Are you still watching" + (title.isEmpty() ? "" : " " + title) + "?", 32, Color.WHITE, true);
        question.setSingleLine(false);
        question.setGravity(Gravity.CENTER);
        question.setPadding(dp(80), 0, dp(80), 0);
        overlay.addView(question);
        TextView note = text("The next episode waits until you say so.", 18, MUTED, false);
        note.setPadding(0, dp(10), 0, dp(28));
        overlay.addView(note);
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setClipChildren(false);
        stillContinue = pill(androidx.media3.ui.R.drawable.exo_icon_play, "Continue watching", "Continue watching", v -> {
            autoAdvanceStreak = 0;
            hideStillWatching();
            playNext(false);
        });
        actions.addView(stillContinue);
        actions.addView(pill(0, "I’m done", "I'm done", v -> {
            autoAdvanceStreak = 0;
            ended = false;
            done();
        }));
        overlay.addView(actions);
        overlay.setClipChildren(false);
        overlay.setVisibility(View.GONE);
        return overlay;
    }

    /** A round dark badge: the arrows, and how far ("10", "+30 s"). */
    private View seekBadge(int icon, boolean back) {
        LinearLayout badge = new LinearLayout(this);
        badge.setOrientation(LinearLayout.VERTICAL);
        badge.setGravity(Gravity.CENTER);
        GradientDrawable circle = new GradientDrawable();
        circle.setShape(GradientDrawable.OVAL);
        circle.setColor(0x99000000);
        badge.setBackground(circle);
        ImageView arrows = new ImageView(this);
        arrows.setImageResource(icon);
        arrows.setImageTintList(ColorStateList.valueOf(Color.WHITE));
        badge.addView(arrows, new LinearLayout.LayoutParams(dp(44), dp(44)));
        TextView amount = text("10", 20, Color.WHITE, true);
        amount.setGravity(Gravity.CENTER);
        badge.addView(amount);
        badge.setContentDescription(back ? "Back" : "Ahead");
        badge.setVisibility(View.GONE);
        badge.setAlpha(0f);
        return badge;
    }

    /** The badge for a jump of `deltaMs` (negative: back), popping in; the other one goes. */
    private void showSeekBadge(long deltaMs) {
        boolean back = deltaMs < 0;
        View badge = back ? backBadge : aheadBadge;
        View other = back ? aheadBadge : backBadge;
        long seconds = Math.abs(deltaMs) / 1000;
        String amount = seconds < 60 ? String.valueOf(seconds) : seconds % 60 == 0 ? (seconds / 60) + " min" : (seconds / 60) + ":" + String.format(Locale.ROOT, "%02d", seconds % 60);
        (back ? backBadgeText : aheadBadgeText).setText(amount);
        other.animate().cancel();
        other.setVisibility(View.GONE);
        other.setAlpha(0f);
        handler.removeCallbacks(hideBadges);
        badge.animate().cancel();
        if (badge.getVisibility() != View.VISIBLE) {
            badge.setVisibility(View.VISIBLE);
            badge.setScaleX(0.8f);
            badge.setScaleY(0.8f);
        } else {
            // Another press: a small pulse
            badge.setScaleX(0.92f);
            badge.setScaleY(0.92f);
        }
        badge.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(140).start();
    }

    private final Runnable hideBadges = () -> {
        for (View badge : new View[] { backBadge, aheadBadge }) {
            if (badge.getVisibility() != View.VISIBLE) continue;
            badge.animate().cancel();
            badge.animate().alpha(0f).scaleX(1.1f).scaleY(1.1f).setDuration(220).withEndAction(() -> badge.setVisibility(View.GONE)).start();
        }
    };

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

    private static ColorStateList focusInk() {
        return new ColorStateList(new int[][] { new int[] { android.R.attr.state_focused }, new int[] {} }, new int[] { INK, Color.WHITE });
    }

    /** A pill: white with dark ink when the remote is on it, glass when not; it grows a little on focus. */
    private TextView pill(int icon, String label, String description, View.OnClickListener onClick) {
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
        ColorStateList ink = focusInk();
        b.setTextColor(ink);
        if (icon != 0) {
            b.setCompoundDrawablesRelativeWithIntrinsicBounds(icon, 0, 0, 0);
            b.setCompoundDrawableTintList(ink);
            b.setCompoundDrawablePadding(label == null ? 0 : dp(6));
        }
        StateListDrawable bg = new StateListDrawable();
        bg.addState(new int[] { android.R.attr.state_focused }, rounded(Color.WHITE, dp(26)));
        bg.addState(new int[] {}, rounded(0x33FFFFFF, dp(26)));
        b.setBackground(bg);
        int padX = label == null ? dp(14) : dp(20);
        b.setPadding(padX, 0, padX, 0);
        b.setMinWidth(dp(52));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52));
        lp.setMarginEnd(dp(12));
        b.setLayoutParams(lp);
        b.setOnFocusChangeListener((v, has) -> v.animate().scaleX(has ? 1.08f : 1f).scaleY(has ? 1.08f : 1f).setDuration(120).start());
        b.setOnClickListener(v -> {
            NavSounds.play(this, NavSounds.SELECT);
            onClick.onClick(v);
        });
        return b;
    }

    private GradientDrawable rounded(int color, int radius) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(radius);
        return d;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static int clampIndex(int i, int length) {
        return Math.max(0, Math.min(length - 1, i));
    }

    private void showControls(View focus) {
        boolean wasShown = controlsShown;
        controlsShown = true;
        hidePauseInfo();
        fadeIn(topBar);
        fadeIn(bottomBar);
        liftOverlays(true);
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
        fadeOut(bottomBar);
        if (started) fadeOut(topBar);
        liftOverlays(false);
        SubtitleView subs = view.getSubtitleView();
        if (subs != null) subs.setBottomPaddingFraction(0.07f);
        handler.removeCallbacks(hideRunnable);
        handler.removeCallbacks(progressTick);
        // The skip offer keeps the remote while it's up, so OK takes it
        if (skipButton.getVisibility() == View.VISIBLE) skipButton.requestFocus();
        else root.requestFocus();
    }

    /** Skip Intro and Up next sit just above the bar while it's up, and in the corner while it isn't. */
    private void liftOverlays(boolean lifted) {
        float y = lifted ? -dp(150) : 0;
        skipButton.animate().translationY(y).setDuration(180).start();
        upNextCard.animate().translationY(y).setDuration(180).start();
    }

    private static void fadeIn(View v) {
        v.animate().cancel();
        if (v.getVisibility() != View.VISIBLE) {
            v.setAlpha(0f);
            v.setVisibility(View.VISIBLE);
        }
        v.animate().alpha(1f).setDuration(160).start();
    }

    private static void fadeOut(View v) {
        v.animate().cancel();
        if (v.getVisibility() != View.VISIBLE) return;
        v.animate().alpha(0f).setDuration(220).withEndAction(() -> v.setVisibility(View.GONE)).start();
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
        long shown = scrubTarget >= 0 ? scrubTarget : position;
        seekBar.update(position, player.getBufferedPosition(), known);
        elapsed.setText(SeekBarView.formatTime(shown));
        remaining.setText(known > 0 ? "−" + SeekBarView.formatTime(Math.max(0, known - shown)) : "");
        java.text.DateFormat timeFormat = DateFormat.getTimeFormat(this);
        clock.setText(timeFormat.format(new Date()));
        if (known > 0) {
            long endAt = System.currentTimeMillis() + (long) ((known - position) / Math.max(0.25f, player.getPlaybackParameters().speed));
            endsAt.setText("Ends at " + timeFormat.format(new Date(endAt)));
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
        if (scrubTarget < 0) scrubFrom = Math.max(0, player.getCurrentPosition());
        long base = scrubTarget >= 0 ? scrubTarget : scrubFrom;
        long target = Math.max(0, base + direction * step);
        if (duration != C.TIME_UNSET && duration > 0) target = Math.min(target, Math.max(0, duration - 1_000));
        scrubTarget = target;
        seekBar.setTarget(target);
        elapsed.setText(SeekBarView.formatTime(target));
        if (target != scrubFrom) showSeekBadge(target - scrubFrom);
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
        handler.postDelayed(hideBadges, 450);
    };

    private void cancelScrub() {
        handler.removeCallbacks(commitScrub);
        scrubTarget = -1;
        if (seekBar != null) seekBar.setTarget(-1);
        if (backBadge != null) hideBadges.run();
    }

    /** On to the next episode: the app plays it (`auto`: it got there by itself — counted for "still watching"). */
    private void playNext(boolean auto) {
        if (auto) autoAdvanceStreak++;
        ended = true;
        done();
    }

    private void showToast(String message) {
        toast.setText(message);
        toast.animate().cancel();
        toast.setAlpha(1f);
        toast.setVisibility(View.VISIBLE);
        handler.removeCallbacks(hideToast);
        handler.postDelayed(hideToast, 2_500);
    }

    private final Runnable hideToast = () -> fadeOut(toast);

    // ── Skip Intro, Up next, still watching, "You're watching" ────────────

    /** Twice a second: the skip offer, and the credits. */
    private final Runnable segmentTick = new Runnable() {
        @Override
        public void run() {
            if (player == null || finishing) return;
            if (started && !segments.isEmpty()) {
                long position = Math.max(0, player.getCurrentPosition());
                Segment offer = skipOffer(position);
                if (offer != skipFor) {
                    skipFor = offer;
                    if (offer == null) hideSkip();
                    else if (prefs.getBoolean("autoSkip", false) && autoSkipped.add(offer.startMs)) {
                        // "Skip intros automatically": each once (a jump back into one plays it)
                        player.seekTo(offer.endMs);
                        showToast(offer.kind.equals("recap") ? "Skipped the recap" : "Skipped the intro");
                    } else showSkip(offer);
                }
                long duration = player.getDuration();
                long credits = duration == C.TIME_UNSET ? -1 : creditsAtMs(duration);
                if (credits >= 0 && hasNext) {
                    boolean inCredits = position >= credits && player.getPlaybackState() != Player.STATE_ENDED;
                    if (inCredits && !creditsDismissed && upNextLeft < 0 && stillWatching.getVisibility() != View.VISIBLE) beginUpNext();
                    // A jump back out of the credits takes the offer away
                    if (position < credits - 1_000 && upNextLeft >= 0) hideUpNext();
                }
            }
            handler.postDelayed(this, 500);
        }
    };

    private void showSkip(Segment offer) {
        String label = offer.kind.equals("recap") ? "Skip Recap" : "Skip Intro";
        skipButton.setText(label);
        skipButton.setContentDescription(label);
        if (skipButton.getVisibility() != View.VISIBLE) fadeIn(skipButton);
        // The remote goes to it, Netflix-style: OK skips (unless a menu or the bar has the remote)
        View focused = getCurrentFocus();
        if (panel.getVisibility() != View.VISIBLE && upNextLeft < 0 && (!controlsShown || focused == null || focused == root)) skipButton.requestFocus();
    }

    private void hideSkip() {
        boolean had = skipButton.hasFocus();
        fadeOut(skipButton);
        if (had) {
            if (controlsShown) seekBar.requestFocus();
            else root.requestFocus();
        }
    }

    private void skipSegment() {
        if (player == null || skipFor == null || skipFor.endMs < 0) return;
        Log.i(TAG, "Skip " + skipFor.kind + " to " + skipFor.endMs + " ms");
        jumpedAt = SystemClock.elapsedRealtime();
        player.seekTo(skipFor.endMs);
        skipFor = null;
        hideSkip();
    }

    /** The credits have begun (or the episode is over): count down to the next — or, after a few in a row, ask first. */
    private void beginUpNext() {
        if (!hasNext) return;
        if (autoAdvanceStreak >= STILL_WATCHING_AFTER - 1) {
            showStillWatching();
            return;
        }
        upNextLeft = UP_NEXT_SECONDS;
        upNextCount.setText("Playing in " + upNextLeft);
        if (skipButton.getVisibility() == View.VISIBLE) hideSkip();
        fadeIn(upNextCard);
        if (panel.getVisibility() != View.VISIBLE) upNextPlay.requestFocus();
        handler.removeCallbacks(upNextTick);
        handler.postDelayed(upNextTick, 1000);
    }

    private final Runnable upNextTick = new Runnable() {
        @Override
        public void run() {
            if (upNextLeft < 0) return;
            upNextLeft--;
            if (upNextLeft <= 0) {
                upNextLeft = -1;
                playNext(true);
                return;
            }
            upNextCount.setText("Playing in " + upNextLeft);
            handler.postDelayed(this, 1000);
        }
    };

    private void hideUpNext() {
        upNextLeft = -1;
        handler.removeCallbacks(upNextTick);
        boolean had = upNextCard.hasFocus();
        fadeOut(upNextCard);
        if (had) {
            if (controlsShown) seekBar.requestFocus();
            else root.requestFocus();
        }
    }

    private void showStillWatching() {
        hideUpNext();
        hideControls();
        if (player != null) player.pause();
        stillWatching.setAlpha(0f);
        stillWatching.setVisibility(View.VISIBLE);
        stillWatching.animate().alpha(1f).setDuration(200).start();
        stillContinue.requestFocus();
    }

    private void hideStillWatching() {
        stillWatching.setVisibility(View.GONE);
    }

    /** Once a second: paused long enough with no key, the film says what it is. */
    private final Runnable pauseInfoTick = new Runnable() {
        @Override
        public void run() {
            if (player == null || finishing) return;
            boolean due = started && !player.getPlayWhenReady() && player.getPlaybackState() != Player.STATE_ENDED
                && panel.getVisibility() != View.VISIBLE && stillWatching.getVisibility() != View.VISIBLE
                && SystemClock.elapsedRealtime() - lastKeyAt >= PAUSE_INFO_AFTER_MS;
            if (due && pauseInfo.getVisibility() != View.VISIBLE) {
                hideControls();
                pauseInfo.setVisibility(View.VISIBLE);
                pauseInfo.animate().alpha(1f).setDuration(600).start();
            }
            handler.postDelayed(this, 1000);
        }
    };

    private void hidePauseInfo() {
        if (pauseInfo.getVisibility() != View.VISIBLE) return;
        pauseInfo.animate().cancel();
        pauseInfo.setAlpha(0f);
        pauseInfo.setVisibility(View.GONE);
    }

    // ── Menus ─────────────────────────────────────────────────────────────

    private void openPanel(int kind, View opener) {
        if (player == null) return;
        panelOpener = opener;
        panelKind = kind;
        panelList.removeAllViews();
        View focus = null;
        switch (kind) {
            case PANEL_AUDIO:
            case PANEL_SUBTITLES:
                focus = fillTracks(kind == PANEL_AUDIO ? C.TRACK_TYPE_AUDIO : C.TRACK_TYPE_TEXT);
                break;
            case PANEL_QUALITY:
                focus = fillQuality();
                break;
            case PANEL_EPISODES:
                focus = fillEpisodes();
                break;
            case PANEL_SETTINGS:
                focus = fillSettings();
                break;
            case PANEL_INFO:
                fillInfo();
                handler.removeCallbacks(infoTick);
                handler.postDelayed(infoTick, 1000);
                break;
            default:
                break;
        }
        panel.setVisibility(View.VISIBLE);
        handler.removeCallbacks(hideRunnable);
        if (focus == null && panelList.getChildCount() > 0) {
            for (int i = 0; i < panelList.getChildCount(); i++) {
                if (panelList.getChildAt(i).isFocusable()) {
                    focus = panelList.getChildAt(i);
                    break;
                }
            }
        }
        if (focus != null) focus.requestFocus();
        else panel.requestFocus();
    }

    private View fillTracks(int type) {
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
            TextView off = panelRow("Off", null, textOff || !anySelected, true, v -> {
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
                String codec = codecName(format);
                String detail = codec != null && !name.contains(codec) ? codec : null;
                if (!playable) detail = (detail == null ? "" : detail + " · ") + "can't play here";
                final int index = i;
                TextView row = panelRow(name, detail, selected, playable, v -> {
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
            panelList.addView(note(type == C.TRACK_TYPE_AUDIO ? "This file has one sound track." : "This file carries no subtitles. Choose them on the title’s page before Play."));
        }
        for (TextView row : rows) panelList.addView(row);
        if (type == C.TRACK_TYPE_TEXT && rows.size() > 1) {
            panelList.addView(note("Size and style are under Settings."));
        }
        return selectedRow != null ? selectedRow : (rows.isEmpty() ? null : rows.get(0));
    }

    private View fillQuality() {
        panelTitle.setText("Quality");
        TextView selectedRow = null;
        for (Source s : sources) {
            boolean selected = s.id.equals(activeSourceId);
            TextView row = panelRow(s.label, s.detail.isEmpty() ? null : s.detail, selected, true, v -> {
                if (selected) {
                    closePanel();
                    return;
                }
                switchTo = s.id;
                done();
            });
            panelList.addView(row);
            if (selected) selectedRow = row;
        }
        panelList.addView(note("Another copy starts where you are. What films start in is My Space → Streaming quality."));
        return selectedRow;
    }

    private View fillEpisodes() {
        panelTitle.setText(season > 0 ? "Season " + season : "Episodes");
        TextView currentRow = null;
        for (Episode e : episodes) {
            boolean current = e.season == season && e.number == episode;
            String label = e.number + ".  " + (e.name.isEmpty() ? "Episode " + e.number : e.name);
            String detail = current ? "Now playing" : e.runtime > 0 ? e.runtime + " min" : null;
            TextView row = panelRow(label, detail, current, true, v -> {
                if (current) {
                    closePanel();
                    return;
                }
                pickedSeason = e.season;
                pickedEpisode = e.number;
                done();
            });
            panelList.addView(row);
            if (current) currentRow = row;
        }
        return currentRow;
    }

    private View fillSettings() {
        panelTitle.setText("Settings");
        View first = valueRow("Playback speed", this::speedLabel, step -> {
            int at = 0;
            for (int i = 0; i < SPEEDS.length; i++) if (Math.abs(SPEEDS[i] - sessionSpeed) < 0.01f) at = i;
            sessionSpeed = SPEEDS[clampIndex(at + step, SPEEDS.length)];
            if (player != null) player.setPlaybackSpeed(sessionSpeed);
        });
        panelList.addView(first);
        panelList.addView(valueRow("Brightness", () -> Math.round(sessionBrightness * 100) + "%", step -> setBrightness(sessionBrightness + step * BRIGHTNESS_STEP)));
        panelList.addView(valueRow("Picture size", () -> RESIZE_NAMES[clampIndex(prefs.getInt("resize", 0), RESIZE_NAMES.length)], step -> {
            int next = clampIndex(prefs.getInt("resize", 0) + step, RESIZE_MODES.length);
            prefs.edit().putInt("resize", next).apply();
            view.setResizeMode(RESIZE_MODES[next]);
        }));
        panelList.addView(valueRow("Subtitle size", () -> SUB_SIZE_NAMES[clampIndex(prefs.getInt("subSize", 1), SUB_SIZE_NAMES.length)], step -> {
            prefs.edit().putInt("subSize", clampIndex(prefs.getInt("subSize", 1) + step, SUB_SIZES.length)).apply();
            applySubtitleStyle();
        }));
        panelList.addView(valueRow("Subtitle style", () -> SUB_STYLE_NAMES[clampIndex(prefs.getInt("subStyle", 0), SUB_STYLE_NAMES.length)], step -> {
            prefs.edit().putInt("subStyle", clampIndex(prefs.getInt("subStyle", 0) + step, SUB_STYLE_NAMES.length)).apply();
            applySubtitleStyle();
        }));
        if (!segments.isEmpty()) {
            panelList.addView(valueRow("Skip intros automatically", () -> prefs.getBoolean("autoSkip", false) ? "On" : "Off",
                step -> prefs.edit().putBoolean("autoSkip", !prefs.getBoolean("autoSkip", false)).apply()));
        }
        panelList.addView(linkRow("Playback info", v -> openPanel(PANEL_INFO, panelOpener)));
        panelList.addView(note("← → change a setting"));
        return first;
    }

    private String speedLabel() {
        if (Math.abs(sessionSpeed - 1f) < 0.01f) return "Normal";
        String n = sessionSpeed == Math.floor(sessionSpeed) ? String.valueOf((int) sessionSpeed) : String.valueOf(sessionSpeed);
        return n + "×";
    }

    private void fillInfo() {
        panelTitle.setText("Playback info");
        panelList.removeAllViews();
        if (player == null) return;
        Format video = player.getVideoFormat();
        Format audio = player.getAudioFormat();
        List<String> lines = new ArrayList<>();
        if (video != null) {
            String fps = video.frameRate > 0 ? String.format(Locale.ROOT, " · %.3g fps", video.frameRate) : "";
            lines.add("Picture: " + video.width + "×" + video.height + " " + videoCodec(video) + (isHdr(video.colorInfo) ? " · HDR" : "") + fps);
        }
        if (videoDecoder != null) lines.add("Picture decoder: " + videoDecoder);
        if (audio != null) {
            String codec = codecName(audio);
            lines.add("Sound: " + (codec != null ? codec : audio.sampleMimeType) + (audio.channelCount > 0 ? " · " + audio.channelCount + " ch" : "")
                + (audio.sampleRate > 0 ? " · " + (audio.sampleRate / 1000) + " kHz" : ""));
        }
        if (audioDecoder != null) lines.add("Sound decoder: " + audioDecoder);
        long ahead = Math.max(0, player.getBufferedPosition() - player.getCurrentPosition());
        lines.add("Loaded ahead: " + (ahead / 1000) + " s");
        lines.add("Playing from: " + (onConverted ? "Real-Debrid's conversion" : urls[urlIndex].startsWith("http://127.0.0.1") ? "the app's relay" : "Real-Debrid") );
        lines.add("Dropped frames: " + droppedFrames);
        Source s = activeSource();
        if (s != null) lines.add("Copy: " + s.label + (s.detail.isEmpty() ? "" : " · " + s.detail));
        if (boostOn) lines.add("Brighter picture: on (GPU)");
        for (String line : lines) {
            TextView row = text(line, 16, Color.WHITE, false);
            row.setSingleLine(false);
            row.setPadding(dp(14), dp(6), dp(14), dp(6));
            panelList.addView(row);
        }
    }

    private final Runnable infoTick = new Runnable() {
        @Override
        public void run() {
            if (panel.getVisibility() != View.VISIBLE || panelKind != PANEL_INFO) return;
            fillInfo();
            handler.postDelayed(this, 1000);
        }
    };

    private static String videoCodec(Format format) {
        String mime = format.sampleMimeType;
        if (mime == null) return "";
        switch (mime) {
            case MimeTypes.VIDEO_H265: return "HEVC";
            case MimeTypes.VIDEO_H264: return "H.264";
            case MimeTypes.VIDEO_AV1: return "AV1";
            case MimeTypes.VIDEO_VP9: return "VP9";
            default: return mime.replace("video/", "");
        }
    }

    private static boolean isHdr(@Nullable ColorInfo color) {
        return color != null && (color.colorTransfer == C.COLOR_TRANSFER_ST2084 || color.colorTransfer == C.COLOR_TRANSFER_HLG);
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

    private TextView note(String message) {
        TextView n = text(message, 15, 0x99FFFFFF, false);
        n.setSingleLine(false);
        n.setPadding(dp(14), dp(10), dp(14), dp(8));
        return n;
    }

    private TextView panelRow(String label, @Nullable String detail, boolean selected, boolean enabled, View.OnClickListener onClick) {
        TextView row = text("", 18, Color.WHITE, selected);
        row.setText(detail == null ? (selected ? "✓  " : "     ") + label : (selected ? "✓  " : "     ") + label + "\n     " + detail);
        row.setSingleLine(false);
        row.setMaxLines(3);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinHeight(dp(52));
        row.setPadding(dp(14), dp(8), dp(14), dp(8));
        row.setFocusable(true);
        row.setClickable(enabled);
        row.setEnabled(enabled);
        row.setSoundEffectsEnabled(false);
        row.setAlpha(enabled ? 1f : 0.45f);
        row.setTextColor(focusInk());
        row.setBackground(rowBackground());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(4);
        row.setLayoutParams(lp);
        row.setOnClickListener(v -> {
            NavSounds.play(this, NavSounds.SELECT);
            onClick.onClick(v);
        });
        return row;
    }

    private StateListDrawable rowBackground() {
        StateListDrawable bg = new StateListDrawable();
        bg.addState(new int[] { android.R.attr.state_focused }, rounded(Color.WHITE, dp(12)));
        bg.addState(new int[] {}, new ColorDrawable(Color.TRANSPARENT));
        return bg;
    }

    /**
     * A setting: its name on the left, "‹ value ›" on the right, which ← →
     * change in place (OK steps it on).
     */
    private View valueRow(String label, java.util.function.Supplier<String> value, Adjust adjust) {
        TextView shown = text("", 18, Color.WHITE, true);
        Runnable refresh = () -> shown.setText("‹  " + value.get() + "  ›");
        refresh.run();
        LinearLayout row = settingRow(label, shown);
        Adjust withRefresh = step -> {
            adjust.by(step);
            refresh.run();
        };
        row.setTag(withRefresh);
        row.setOnClickListener(v -> {
            NavSounds.play(this, NavSounds.SELECT);
            withRefresh.by(1);
        });
        return row;
    }

    /** A row of Settings that opens something: its name, and › on the right. */
    private View linkRow(String label, View.OnClickListener onClick) {
        LinearLayout row = settingRow(label, text("›", 22, Color.WHITE, true));
        row.setOnClickListener(v -> {
            NavSounds.play(this, NavSounds.SELECT);
            onClick.onClick(v);
        });
        return row;
    }

    /** The row itself: one focusable line, its two texts inked by its focus. */
    private LinearLayout settingRow(String label, TextView end) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(50));
        row.setPadding(dp(14), dp(6), dp(14), dp(6));
        row.setFocusable(true);
        row.setClickable(true);
        row.setSoundEffectsEnabled(false);
        row.setBackground(rowBackground());
        TextView name = text(label, 18, Color.WHITE, false);
        for (TextView t : new TextView[] { name, end }) {
            t.setTextColor(focusInk());
            t.setDuplicateParentStateEnabled(true);
        }
        row.addView(name, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout.LayoutParams endLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        endLp.setMarginStart(dp(16));
        row.addView(end, endLp);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(2);
        row.setLayoutParams(lp);
        return row;
    }

    private void closePanel() {
        if (panel == null || panel.getVisibility() != View.VISIBLE) return;
        panel.setVisibility(View.GONE);
        handler.removeCallbacks(infoTick);
        panelKind = 0;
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

    // ── Subtitles' look, brightness ───────────────────────────────────────

    private void applySubtitleStyle() {
        SubtitleView subs = view.getSubtitleView();
        if (subs == null) return;
        int style = clampIndex(prefs.getInt("subStyle", 0), SUB_STYLE_NAMES.length);
        // Read from across the room: bold, a size that doesn't follow the file's
        CaptionStyleCompat look;
        if (style == 1) {
            look = new CaptionStyleCompat(Color.WHITE, 0xCC000000, Color.TRANSPARENT, CaptionStyleCompat.EDGE_TYPE_NONE, Color.TRANSPARENT, Typeface.DEFAULT_BOLD);
        } else {
            int ink = style == 2 ? 0xFFFFE14D : Color.WHITE;
            look = new CaptionStyleCompat(ink, Color.TRANSPARENT, Color.TRANSPARENT, CaptionStyleCompat.EDGE_TYPE_OUTLINE, Color.BLACK, Typeface.DEFAULT_BOLD);
        }
        subs.setStyle(look);
        subs.setApplyEmbeddedStyles(false);
        subs.setApplyEmbeddedFontSizes(false);
        subs.setFractionalTextSize(SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * SUB_SIZES[clampIndex(prefs.getInt("subSize", 1), SUB_SIZES.length)]);
        subs.setBottomPaddingFraction(controlsShown ? 0.3f : 0.07f);
    }

    /** Brighter is allowed for a copy up to 1080p that isn't HDR (see the class comment), and only if it hasn't failed here. */
    private boolean boostAllowed() {
        if (boostFailed) return false;
        Format video = player == null ? null : player.getVideoFormat();
        if (video != null) return Math.max(video.width, video.height) <= 1920 && Math.min(video.width, video.height) <= 1088 && !isHdr(video.colorInfo);
        Source s = activeSource();
        return s != null && !s.label.equals("4K") && !s.hdr;
    }

    private void setBrightness(float requested) {
        float level = Math.round(Math.max(BRIGHTNESS_MIN, Math.min(BRIGHTNESS_MAX, requested)) * 10f) / 10f;
        if (level > 1f && !boostAllowed()) {
            level = 1f;
            showToast(boostFailed ? "Brighter didn’t work on this TV" : "Brighter is for HD copies — choose 1080p or less in Quality");
        }
        sessionBrightness = level;
        applyBrightnessLayer();
        if (level > 1f) {
            if (boostOn) player.setVideoEffects(brighterEffects(level));
            else rebuildBrighter();
        } else if (boostOn) {
            player.setVideoEffects(Collections.emptyList());
        }
    }

    private void applyBrightnessLayer() {
        dim.setAlpha(sessionBrightness < 1f ? Math.min(0.75f, 1f - sessionBrightness) : 0f);
    }

    /** The first step past 100%: the player rebuilt with an effects pipeline, where the film is. */
    private void rebuildBrighter() {
        if (player == null) return;
        long at = Math.max(0, player.getCurrentPosition());
        boolean play = player.getPlayWhenReady();
        Log.i(TAG, "Brighter: rebuilding the player with the GPU pipeline at " + at + " ms");
        boostOn = true;
        boostSince = SystemClock.elapsedRealtime();
        releasePlayer();
        buildPlayer();
        load(at, play);
    }

    /** Brighter didn't take on this TV: back to the plain player, at 100%. */
    private void dropBrighter() {
        if (player == null) return;
        long at = Math.max(0, player.getCurrentPosition());
        Log.w(TAG, "Brighter failed: back to the plain player");
        boostFailed = true;
        boostOn = false;
        sessionBrightness = 1f;
        applyBrightnessLayer();
        releasePlayer();
        buildPlayer();
        load(at, true);
        showToast("Brighter didn’t work on this TV");
    }

    /**
     * A gamma lift: shadows and mid-tones come up, black stays black and white
     * white — the look of a film lifted, not washed out (an offset would grey
     * the blacks). `level` 1.5 raises a mid-grey from 50% to 63%.
     */
    private static List<Effect> brighterEffects(float level) {
        int n = 17;
        float exponent = 1f / Math.max(1f, level);
        int[] curve = new int[n];
        for (int i = 0; i < n; i++) curve[i] = Math.round(255f * (float) Math.pow(i / (float) (n - 1), exponent));
        int[][][] cube = new int[n][n][n];
        for (int r = 0; r < n; r++) {
            for (int g = 0; g < n; g++) {
                for (int b = 0; b < n; b++) cube[r][g][b] = Color.argb(255, curve[r], curve[g], curve[b]);
            }
        }
        List<Effect> effects = new ArrayList<>();
        effects.add(SingleColorLut.createFromCube(cube));
        return effects;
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
        // Someone's there: the clock for "You're watching" and "still watching" starts again
        lastKeyAt = SystemClock.elapsedRealtime();
        autoAdvanceStreak = 0;
        // "You're watching": the first press just brings the controls back
        if (pauseInfo.getVisibility() == View.VISIBLE && key != KeyEvent.KEYCODE_BACK) {
            hidePauseInfo();
            showControls(playPause);
            swallowUp = key;
            return true;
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
                scrub(1, event);
                return true;
            case KeyEvent.KEYCODE_MEDIA_REWIND:
            case KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD:
                scrub(-1, event);
                return true;
            case KeyEvent.KEYCODE_MEDIA_NEXT:
                if (hasNext) playNext(false);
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

        // "Are you still watching?" and Up next: the remote stays on their buttons
        if (stillWatching.getVisibility() == View.VISIBLE) return keepFocusIn(stillWatching, arrow);
        if (upNextLeft >= 0 && upNextCard.hasFocus()) {
            if (arrow == NavSounds.UP || arrow == NavSounds.DOWN) {
                if (arrow == NavSounds.UP) return true;
                showControls(seekBar);
                seekBar.requestFocus();
                return true;
            }
            return keepFocusIn(upNextCard, arrow);
        }

        // A menu is open: the arrows move in it (Android's focus), ← → change a setting, OK chooses
        if (panel.getVisibility() == View.VISIBLE) {
            View focused = getCurrentFocus();
            if (focused == null || !isInside(focused, panel)) {
                View first = panelList.getChildCount() > 0 ? panelList.getChildAt(0) : null;
                if (first != null) first.requestFocus();
                return true;
            }
            if ((arrow == NavSounds.LEFT || arrow == NavSounds.RIGHT) && focused.getTag() instanceof Adjust) {
                ((Adjust) focused.getTag()).by(arrow == NavSounds.RIGHT ? 1 : -1);
                return true;
            }
            // Not out of the menu sideways
            return arrow == NavSounds.LEFT || arrow == NavSounds.RIGHT;
        }

        boolean skipUp = skipButton.getVisibility() == View.VISIBLE;
        if (!controlsShown) {
            if (ok) {
                // OK with a jump being chosen makes it now; with Skip Intro up, skips; else plays/pauses
                if (scrubTarget >= 0) {
                    handler.removeCallbacks(commitScrub);
                    commitScrub.run();
                    return true;
                }
                if (skipUp) {
                    NavSounds.play(this, NavSounds.SELECT);
                    skipSegment();
                    return true;
                }
                togglePlay();
                NavSounds.play(this, NavSounds.SELECT);
                showControls(seekBar);
                return true;
            }
            // ← →: the jump, shown on the film (Netflix-style), the controls staying away
            if (arrow == NavSounds.LEFT || arrow == NavSounds.RIGHT) {
                scrub(arrow == NavSounds.RIGHT ? 1 : -1, event);
                return true;
            }
            // ↓ goes straight to the buttons (Audio, Subtitles, ...); ↑ to the time bar
            showControls(arrow == NavSounds.DOWN ? playPause : seekBar);
            if (arrow == NavSounds.DOWN) playPause.requestFocus();
            else seekBar.requestFocus();
            return true;
        }

        scheduleHide();
        View focused = getCurrentFocus();
        if (focused == skipButton) {
            if (arrow == NavSounds.DOWN) {
                seekBar.requestFocus();
                return true;
            }
            return !ok; // OK clicks it; nothing beside it
        }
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
                return true;
            }
            // ↑: Skip Intro or Up next, when they're up; nothing else above the bar
            if (skipUp) skipButton.requestFocus();
            else if (upNextLeft >= 0) upNextPlay.requestFocus();
            return true;
        }
        if (focused != null && isInside(focused, buttons)) {
            if (arrow == NavSounds.UP) {
                seekBar.requestFocus();
                return true;
            }
            if (arrow == NavSounds.DOWN) return true;
            // At the row's ends the focus stays (and nothing ticks)
            if (arrow == NavSounds.LEFT && focused == buttons.getChildAt(0)) return true;
            if (arrow == NavSounds.RIGHT && focused == buttons.getChildAt(buttons.getChildCount() - 1)) return true;
            return false; // Android moves the focus along the row; OK clicks
        }
        if (focused != null && isInside(focused, upNextCard)) return keepFocusIn(upNextCard, arrow);
        // The focus is nowhere useful: back on the bar
        seekBar.requestFocus();
        return true;
    }

    /** Within an overlay's row of buttons: ← → move along it (Android's focus), ↑ ↓ stay; OK clicks. */
    private boolean keepFocusIn(View overlay, int arrow) {
        View focused = getCurrentFocus();
        if (focused == null || !isInside(focused, overlay)) {
            View target = overlay == stillWatching ? stillContinue : upNextPlay;
            target.requestFocus();
            return true;
        }
        if (arrow == NavSounds.UP || arrow == NavSounds.DOWN) return true;
        if (arrow == NavSounds.LEFT || arrow == NavSounds.RIGHT) {
            View next = focused.focusSearch(arrow == NavSounds.LEFT ? View.FOCUS_LEFT : View.FOCUS_RIGHT);
            if (next == null || !isInside(next, overlay)) return true;
        }
        return false;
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

    /** Back: a menu closes (Playback info back to Settings), then a jump being chosen, Up next, the controls, then the player. */
    private void onBack() {
        if (stillWatching.getVisibility() == View.VISIBLE) {
            autoAdvanceStreak = 0;
            ended = false;
            done();
        } else if (panel != null && panel.getVisibility() == View.VISIBLE) {
            if (panelKind == PANEL_INFO) openPanel(PANEL_SETTINGS, panelOpener);
            else closePanel();
        } else if (scrubTarget >= 0) {
            cancelScrub();
            updateProgress();
            scheduleHide();
        } else if (upNextLeft >= 0) {
            creditsDismissed = true;
            hideUpNext();
        } else if (controlsShown && started) {
            hideControls();
        } else {
            done();
        }
    }

    // ── Playing ───────────────────────────────────────────────────────────

    /** The next way of playing the file, from where it is; false when there's none left. */
    private boolean nextSource() {
        long at = Math.max(0, player.getCurrentPosition());
        if (!onConverted && urlIndex + 1 < urls.length) {
            urlIndex++;
            Log.i(TAG, "Next link (" + (urlIndex + 1) + " of " + urls.length + ")");
            load(at, true);
            return true;
        }
        if (!onConverted && !TextUtils.isEmpty(convertedUrl)) {
            onConverted = true;
            Log.i(TAG, "Real-Debrid's conversion");
            load(at, true);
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
            if (state == Player.STATE_ENDED) onEnded();
        }

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            if (isPlaying) hidePauseInfo();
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
            // Leaving: the surface going away can time out the player; nothing to recover
            if (finishing) return;
            Log.w(TAG, "Playback error " + e.getErrorCodeName(), e);
            // Just after Brighter was switched on: that's what broke — back to the plain player
            if (boostOn && SystemClock.elapsedRealtime() - boostSince < BOOST_TRIAL_MS) {
                dropBrighter();
                return;
            }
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

    /** The episode's over: the next one (asking first after a few in a row), else back to the app. */
    private void onEnded() {
        if (!hasNext) {
            ended = true;
            done();
            return;
        }
        if (stillWatching.getVisibility() == View.VISIBLE) return;
        if (autoAdvanceStreak >= STILL_WATCHING_AFTER - 1) {
            showStillWatching();
            return;
        }
        playNext(true);
    }

    /** Which decoders play the film, and the frames it drops (in the log, and in Playback info). */
    private final AnalyticsListener analytics = new AnalyticsListener() {
        @Override
        public void onVideoDecoderInitialized(@NonNull EventTime time, @NonNull String name, long initializedMs, long initializationMs) {
            videoDecoder = name;
            Log.i(TAG, "Picture: " + name);
        }

        @Override
        public void onAudioDecoderInitialized(@NonNull EventTime time, @NonNull String name, long initializedMs, long initializationMs) {
            audioDecoder = name;
            Log.i(TAG, "Sound: " + name);
        }

        @Override
        public void onDroppedVideoFrames(@NonNull EventTime time, int dropped, long elapsedMs) {
            droppedFrames += dropped;
        }
    };

    /** Straight to Real-Debrid's conversion: another link to the same file wouldn't decode either. */
    private boolean nextConvertedSource() {
        if (TextUtils.isEmpty(convertedUrl)) return false;
        onConverted = true;
        load(Math.max(0, player.getCurrentPosition()), true);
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

    /** Back to the app, saying where the film got to — and what the viewer picked, if anything. */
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
        if (switchTo != null) result.putExtra(RESULT_SWITCH_TO, switchTo);
        if (pickedSeason >= 0 && pickedEpisode >= 0) {
            result.putExtra(RESULT_PLAY_SEASON, pickedSeason);
            result.putExtra(RESULT_PLAY_EPISODE, pickedEpisode);
        }
        if (error != null) result.putExtra(RESULT_ERROR, started ? "stopped: " + error : error);
        setResult(RESULT_OK, result);
        // Let go of the decoders now, before the window's surface goes: detaching a surface from a playing
        // player (worse with Brighter's GPU pipeline) can hold the screen up for seconds
        releasePlayer();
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
        releasePlayer();
    }
}
