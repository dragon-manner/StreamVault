package site.streamvault.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.Settings;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.MimeTypeMap;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.io.File;
import java.io.IOException;
import java.util.List;
import java.util.Locale;

/**
 * What the StreamVault app needs from Android that a web view can't do:
 * the system downloader (offline copies, app updates), a local server that
 * plays downloaded files back with seeking, opening a file in another app,
 * installing an update, full-screen sideways playback — and Premium played
 * through the phone (RdStreamServer: Real-Debrid files relayed, loaded far
 * ahead, their Dolby/DTS audio converted).
 *
 * The TypeScript side is app/src/native/platform.ts (SvNativePlugin).
 */
@CapacitorPlugin(name = "SvNative")
public class SvNativePlugin extends Plugin {

    private LocalFileServer fileServer;
    private RdStreamServer rdServer;

    private synchronized RdStreamServer rd() throws IOException {
        if (rdServer == null) {
            boolean debuggable = (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            RdStreamServer server = new RdStreamServer(getContext(), debuggable);
            server.start();
            rdServer = server;
        }
        return rdServer;
    }

    @PluginMethod
    public void rdCaps(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("canConvert", rd().canConvert());
            call.resolve(result);
        } catch (IOException e) {
            call.reject("Couldn't start the Premium server", e);
        }
    }

    @PluginMethod
    public void rdOpen(PluginCall call) {
        try {
            JSArray list = call.getArray("urls");
            List<String> urls = new java.util.ArrayList<>();
            if (list != null) for (int i = 0; i < list.length(); i++) urls.add(list.getString(i));
            RdStreamServer server = rd();
            String token = server.open(
                    urls,
                    call.getData().optLong("size", 0),
                    call.getData().optDouble("duration", 0),
                    call.getData().optInt("audioIndex", 0),
                    call.getData().optString("videoCodec", ""),
                    call.getData().optBoolean("preroll", false)
            );
            JSObject result = new JSObject();
            result.put("token", token);
            result.put("fileUrl", server.fileUrl(token));
            result.put("convertUrl", server.canConvert() ? server.convertUrl(token) : JSObject.NULL);
            call.resolve(result);
        } catch (IllegalArgumentException | JSONException e) {
            call.reject(e.getMessage());
        } catch (IOException e) {
            call.reject("Couldn't start the Premium server", e);
        }
    }

    /** What a file opened before its tracks were known holds (src/lib/premiumMedia) — RdStreamServer.configure. */
    @PluginMethod
    public void rdConfigure(PluginCall call) {
        String token = call.getString("token");
        if (token != null && rdServer != null) {
            rdServer.configure(
                    token,
                    call.getData().optDouble("duration", 0),
                    call.getData().optInt("audioIndex", -1),
                    call.getData().optString("videoCodec", "")
            );
        }
        call.resolve();
    }

    @PluginMethod
    public void rdPlay(PluginCall call) {
        String token = call.getString("token");
        if (token != null && rdServer != null) rdServer.play(token);
        call.resolve();
    }

    @PluginMethod
    public void rdClose(PluginCall call) {
        String token = call.getString("token");
        if (token != null && rdServer != null) rdServer.close(token);
        call.resolve();
    }

    private DownloadManager downloads() {
        return (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
    }

    /** App-specific external storage: no permission needed, removed with the app. */
    private File folder(String kind) {
        String type = "updates".equals(kind) ? Environment.DIRECTORY_DOWNLOADS : Environment.DIRECTORY_MOVIES;
        File dir = getContext().getExternalFilesDir(type);
        if (dir == null) dir = new File(getContext().getFilesDir(), type);
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return dir;
    }

    private boolean isOurs(File file) {
        try {
            String path = file.getCanonicalPath();
            return path.startsWith(folder("media").getCanonicalPath()) || path.startsWith(folder("updates").getCanonicalPath());
        } catch (IOException e) {
            return false;
        }
    }

    private static String safeName(String name) {
        String cleaned = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", " ").trim();
        if (cleaned.isEmpty()) cleaned = "video";
        return cleaned.length() > 120 ? cleaned.substring(cleaned.length() - 120) : cleaned;
    }

    @PluginMethod
    public void enqueue(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("A download needs an http(s) address");
            return;
        }
        String kind = call.getString("folder", "media");
        File dir = folder(kind);
        String name = safeName(call.getString("fileName"));
        File target = new File(dir, name);
        if ("updates".equals(kind)) {
            //noinspection ResultOfMethodCallIgnored
            target.delete();
        } else {
            int dot = name.lastIndexOf('.');
            String base = dot > 0 ? name.substring(0, dot) : name;
            String ext = dot > 0 ? name.substring(dot) : "";
            for (int n = 1; target.exists(); n++) target = new File(dir, base + " (" + n + ")" + ext);
        }

        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
        request.setTitle(call.getString("title", name));
        request.setDescription(call.getString("description", "StreamVault"));
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        request.setDestinationUri(Uri.fromFile(target));
        boolean wifiOnly = Boolean.TRUE.equals(call.getBoolean("wifiOnly", false));
        request.setAllowedOverMetered(!wifiOnly);
        request.setAllowedOverRoaming(!wifiOnly);
        if ("updates".equals(kind)) request.setMimeType("application/vnd.android.package-archive");

        long id = downloads().enqueue(request);
        JSObject result = new JSObject();
        result.put("id", String.valueOf(id));
        result.put("path", target.getAbsolutePath());
        call.resolve(result);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSArray ids = call.getArray("ids");
        JSArray items = new JSArray();
        try {
            List<String> list = ids == null ? java.util.Collections.emptyList() : ids.toList();
            if (!list.isEmpty()) {
                long[] numeric = new long[list.size()];
                for (int i = 0; i < list.size(); i++) numeric[i] = Long.parseLong(list.get(i));
                DownloadManager.Query query = new DownloadManager.Query().setFilterById(numeric);
                try (Cursor c = downloads().query(query)) {
                    while (c != null && c.moveToNext()) {
                        JSObject item = new JSObject();
                        item.put("id", String.valueOf(c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_ID))));
                        int status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                        int reason = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                        item.put("status", statusName(status));
                        item.put("bytes", c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)));
                        item.put("total", c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)));
                        String why = reasonText(status, reason);
                        if (why != null) item.put("reason", why);
                        items.put(item);
                    }
                }
            }
        } catch (JSONException | NumberFormatException e) {
            call.reject("Bad download ids", e);
            return;
        }
        JSObject result = new JSObject();
        result.put("items", items);
        call.resolve(result);
    }

    private static String statusName(int status) {
        switch (status) {
            case DownloadManager.STATUS_SUCCESSFUL:
                return "done";
            case DownloadManager.STATUS_FAILED:
                return "failed";
            case DownloadManager.STATUS_PAUSED:
                return "paused";
            case DownloadManager.STATUS_RUNNING:
                return "running";
            default:
                return "pending";
        }
    }

    private static String reasonText(int status, int reason) {
        if (status == DownloadManager.STATUS_PAUSED) {
            switch (reason) {
                case DownloadManager.PAUSED_QUEUED_FOR_WIFI:
                    return "Waiting for Wi-Fi";
                case DownloadManager.PAUSED_WAITING_FOR_NETWORK:
                    return "Waiting for a connection";
                case DownloadManager.PAUSED_WAITING_TO_RETRY:
                    return "Retrying";
                default:
                    return null;
            }
        }
        if (status == DownloadManager.STATUS_FAILED) {
            switch (reason) {
                case DownloadManager.ERROR_INSUFFICIENT_SPACE:
                    return "Not enough storage";
                case DownloadManager.ERROR_FILE_ALREADY_EXISTS:
                    return "The file already exists";
                case DownloadManager.ERROR_CANNOT_RESUME:
                    return "The link expired — download it again";
                default:
                    return "The download failed (" + reason + ")";
            }
        }
        return null;
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = call.getString("id");
        if (id != null) {
            try {
                downloads().remove(Long.parseLong(id));
            } catch (NumberFormatException ignored) {
                // not one of ours
            }
        }
        String path = call.getString("path");
        if (path != null) {
            File file = new File(path);
            if (isOurs(file)) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void serve(PluginCall call) {
        String path = call.getString("path");
        File file = path == null ? null : new File(path);
        if (file == null || !file.isFile() || !isOurs(file)) {
            call.reject("That download is no longer on this phone");
            return;
        }
        try {
            if (fileServer == null) {
                fileServer = new LocalFileServer();
                fileServer.start();
            }
            JSObject result = new JSObject();
            result.put("url", fileServer.urlFor(file));
            call.resolve(result);
        } catch (IOException e) {
            call.reject("Couldn't open the file for playback", e);
        }
    }

    private static String mimeOf(File file) {
        String name = file.getName().toLowerCase(Locale.ROOT);
        String ext = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1) : "";
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if ("mkv".equals(ext)) return "video/x-matroska";
        return mime != null ? mime : "video/*";
    }

    private Uri shareable(File file) {
        return FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
    }

    @PluginMethod
    public void openWith(PluginCall call) {
        String path = call.getString("path");
        File file = path == null ? null : new File(path);
        if (file == null || !file.isFile() || !isOurs(file)) {
            call.reject("That download is no longer on this phone");
            return;
        }
        Intent view = new Intent(Intent.ACTION_VIEW);
        view.setDataAndType(shareable(file), call.getString("mimeType", mimeOf(file)));
        view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(view, "Play with");
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(chooser);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No video player app is installed");
        }
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String path = call.getString("path");
        File file = path == null ? null : new File(path);
        if (file == null || !file.isFile() || !isOurs(file)) {
            call.reject("The update file is missing");
            return;
        }
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
            allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(allow);
            JSObject result = new JSObject();
            result.put("needsPermission", true);
            call.resolve(result);
            return;
        }
        Intent install = new Intent(Intent.ACTION_VIEW);
        install.setDataAndType(shareable(file), "application/vnd.android.package-archive");
        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(install);
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void setImmersive(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            if (enabled) {
                controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsetsCompat.Type.systemBars());
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars());
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            call.resolve();
        });
    }

    /**
     * The player's brightness slider on a phone or tablet: the screen's own brightness for this window (what
     * Netflix's slider does — the picture itself isn't touched, so it costs nothing). 0–1; a negative level or
     * none gives it back to the system (the player closing). src/lib/playerBrightness.ts.
     */
    @PluginMethod
    public void setBrightness(PluginCall call) {
        Double level = call.getDouble("level");
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            WindowManager.LayoutParams attrs = window.getAttributes();
            attrs.screenBrightness = level == null || level < 0
                ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                : (float) Math.max(0.01, Math.min(1.0, level));
            window.setAttributes(attrs);
            call.resolve();
        });
    }

    /** The screen's brightness now, 0–1: this window's own when it has one, else the system's setting. */
    @PluginMethod
    public void getBrightness(PluginCall call) {
        JSObject result = new JSObject();
        float own = getActivity().getWindow().getAttributes().screenBrightness;
        if (own >= 0) {
            result.put("level", own);
            call.resolve(result);
            return;
        }
        try {
            int value = Settings.System.getInt(getContext().getContentResolver(), Settings.System.SCREEN_BRIGHTNESS);
            // Most devices count to 255; some (Xiaomi) to 2047 or more — the platform says
            int max = 255;
            int id = android.content.res.Resources.getSystem().getIdentifier("config_screenBrightnessSettingMaximum", "integer", "android");
            if (id != 0) max = Math.max(1, android.content.res.Resources.getSystem().getInteger(id));
            result.put("level", Math.max(0.0, Math.min(1.0, value / (double) max)));
        } catch (Settings.SettingNotFoundException | android.content.res.Resources.NotFoundException e) {
            // Unknown: the slider starts mid-way
        }
        call.resolve(result);
    }

    /**
     * What this device is: a TV gets the remote-driven layout (app/src/tv/).
     * And which pictures its chip decodes, for Android's own player
     * (PlayerActivity): HEVC by any decoder, AV1 only in hardware (in
     * software it's too heavy for most phones at 1080p).
     */
    @PluginMethod
    public void device(PluginCall call) {
        JSObject result = new JSObject();
        result.put("tv", MainActivity.isTv(getContext()));
        boolean hevc = false;
        boolean av1 = false;
        try {
            for (android.media.MediaCodecInfo info : new android.media.MediaCodecList(android.media.MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
                if (info.isEncoder()) continue;
                boolean hardwareAv1 = false;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) hardwareAv1 = info.isHardwareAccelerated();
                for (String type : info.getSupportedTypes()) {
                    if ("video/hevc".equalsIgnoreCase(type)) hevc = true;
                    if ("video/av01".equalsIgnoreCase(type) && hardwareAv1) av1 = true;
                }
            }
        } catch (RuntimeException e) {
            // Unknown: the page's own probe decides
        }
        result.put("hevc", hevc);
        result.put("av1", av1);
        call.resolve(result);
    }

    /**
     * Play a Premium file in Android's own player (PlayerActivity) and
     * answer, once the viewer is back, where it got to. Subtitles come as
     * WebVTT text (the app has the cues already) and are kept in a file for it.
     */
    @PluginMethod
    public void playNative(PluginCall call) {
        JSArray given = call.getArray("urls");
        java.util.ArrayList<String> urls = new java.util.ArrayList<>();
        try {
            if (given != null) for (Object url : given.toList()) if (url instanceof String && !((String) url).isEmpty()) urls.add((String) url);
        } catch (JSONException e) {
            call.reject("Bad urls");
            return;
        }
        Intent intent = new Intent(getContext(), PlayerActivity.class);
        intent.putExtra(PlayerActivity.EXTRA_URLS, urls.toArray(new String[0]));
        intent.putExtra(PlayerActivity.EXTRA_CONVERTED_URL, call.getString("convertedUrl"));
        intent.putExtra(PlayerActivity.EXTRA_TITLE, call.getString("title", ""));
        intent.putExtra(PlayerActivity.EXTRA_SUBTITLE, call.getString("subtitle"));
        Double startS = call.getDouble("startS");
        intent.putExtra(PlayerActivity.EXTRA_START_MS, startS == null ? 0L : Math.round(startS * 1000));
        intent.putExtra(PlayerActivity.EXTRA_AUDIO_LANG, call.getString("audioLang"));
        intent.putExtra(PlayerActivity.EXTRA_HAS_NEXT, Boolean.TRUE.equals(call.getBoolean("hasNext", false)));
        intent.putExtra(PlayerActivity.EXTRA_NEXT_LABEL, call.getString("nextLabel"));
        intent.putExtra(PlayerActivity.EXTRA_OVERVIEW, call.getString("overview"));
        // Quality, Episodes and the skip times go as JSON text (PlayerActivity reads them)
        JSArray sources = call.getArray("sources");
        if (sources != null) intent.putExtra(PlayerActivity.EXTRA_SOURCES, sources.toString());
        intent.putExtra(PlayerActivity.EXTRA_ACTIVE_SOURCE, call.getString("activeSource"));
        JSArray episodes = call.getArray("episodes");
        if (episodes != null) intent.putExtra(PlayerActivity.EXTRA_EPISODES, episodes.toString());
        Integer season = call.getInt("season");
        Integer episode = call.getInt("episode");
        if (season != null) intent.putExtra(PlayerActivity.EXTRA_SEASON, (int) season);
        if (episode != null) intent.putExtra(PlayerActivity.EXTRA_EPISODE, (int) episode);
        JSObject segments = call.getObject("segments");
        if (segments != null) intent.putExtra(PlayerActivity.EXTRA_SEGMENTS, segments.toString());
        String vtt = call.getString("subtitlesVtt");
        File subs = new File(getContext().getCacheDir(), "player-subtitles.vtt");
        if (subs.exists()) subs.delete();
        if (vtt != null && !vtt.isEmpty()) {
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(subs)) {
                out.write(vtt.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                intent.putExtra(PlayerActivity.EXTRA_SUBS_PATH, subs.getAbsolutePath());
                intent.putExtra(PlayerActivity.EXTRA_SUBS_LANG, call.getString("subtitlesLang"));
            } catch (IOException e) {
                // Plays without them
            }
        }
        // What the page needs to finish the job (save the progress, go back to the title) if it's rebuilt while
        // the player plays — the reply below then has no page to go to (MainActivity: the renderer ended for memory)
        getContext().getSharedPreferences(PENDING_PREFS, Context.MODE_PRIVATE).edit()
            .putString("context", call.getString("context"))
            .remove("result")
            .apply();
        // Behind the player, the page's renderer may go first if the film needs its memory (MainActivity)
        Activity activity = getActivity();
        if (activity instanceof MainActivity) activity.runOnUiThread(() -> ((MainActivity) activity).yieldRenderer(true));
        startActivityForResult(call, intent, "nativePlayerDone");
    }

    private static final String PENDING_PREFS = "sv-native-playback";

    /**
     * The player's answer, kept until the page takes it: the page that asked
     * may have been rebuilt meanwhile, and the new one finishes the job.
     * Taking it clears it (the page that asked takes it too, so it's never
     * applied twice).
     */
    @PluginMethod
    public void takeNativeResult(PluginCall call) {
        android.content.SharedPreferences prefs = getContext().getSharedPreferences(PENDING_PREFS, Context.MODE_PRIVATE);
        String result = prefs.getString("result", null);
        prefs.edit().remove("result").remove("context").apply();
        JSObject answer = new JSObject();
        if (result != null) {
            try {
                answer.put("result", new JSObject(result));
            } catch (JSONException e) {
                // Unreadable: nothing to finish
            }
        }
        call.resolve(answer);
    }

    @ActivityCallback
    private void nativePlayerDone(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject answer = new JSObject();
        Intent data = result.getData();
        answer.put("positionS", data == null ? 0 : data.getLongExtra(PlayerActivity.RESULT_POSITION_MS, 0) / 1000.0);
        answer.put("durationS", data == null ? 0 : data.getLongExtra(PlayerActivity.RESULT_DURATION_MS, 0) / 1000.0);
        answer.put("ended", data != null && data.getBooleanExtra(PlayerActivity.RESULT_ENDED, false));
        String error = data == null ? null : data.getStringExtra(PlayerActivity.RESULT_ERROR);
        if (error != null) answer.put("error", error);
        String switchTo = data == null ? null : data.getStringExtra(PlayerActivity.RESULT_SWITCH_TO);
        if (switchTo != null) answer.put("switchTo", switchTo);
        if (data != null && data.hasExtra(PlayerActivity.RESULT_PLAY_EPISODE)) {
            answer.put("playSeason", data.getIntExtra(PlayerActivity.RESULT_PLAY_SEASON, 0));
            answer.put("playEpisode", data.getIntExtra(PlayerActivity.RESULT_PLAY_EPISODE, 0));
        }
        android.content.SharedPreferences prefs = getContext().getSharedPreferences(PENDING_PREFS, Context.MODE_PRIVATE);
        String context = prefs.getString("context", null);
        if (context != null) {
            JSObject pending = new JSObject();
            pending.put("context", context);
            pending.put("positionS", answer.optDouble("positionS", 0));
            pending.put("durationS", answer.optDouble("durationS", 0));
            pending.put("ended", answer.optBoolean("ended", false));
            prefs.edit().putString("result", pending.toString()).apply();
        }
        call.resolve(answer);
    }

    /**
     * The TV's navigation tick (or OK's click) for a move the web page made —
     * its remote navigation is its own (app/src/tv/tvRemote.ts), so Android
     * never plays them for it. Answered at once; the sound plays on its own.
     */
    @PluginMethod
    public void navSound(PluginCall call) {
        NavSounds.play(getContext(), NavSounds.forName(call.getString("kind")));
        call.resolve();
    }

    /**
     * Why the app last closed on its own, once (Diagnostics): a crash written
     * down, the page's renderer replaced, Android's reason for ending it.
     * Null when nothing went wrong.
     */
    @PluginMethod
    public void diagnostics(PluginCall call) {
        JSObject result = new JSObject();
        String report = Diagnostics.takeReport(getContext());
        if (report != null) result.put("report", report);
        call.resolve(result);
    }

    /** A TV's web view doesn't always raise the keyboard when a field is chosen with the remote. */
    @PluginMethod
    public void showKeyboard(PluginCall call) {
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            android.view.inputmethod.InputMethodManager imm =
                (android.view.inputmethod.InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) imm.showSoftInput(getBridge().getWebView(), android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT);
            call.resolve();
        });
    }

    @PluginMethod
    public void freeSpace(PluginCall call) {
        StatFs stat = new StatFs(folder("media").getAbsolutePath());
        JSObject result = new JSObject();
        result.put("bytes", stat.getAvailableBytes());
        call.resolve(result);
    }

    /**
     * A TV: StreamVault's row (`picks`) and Continue watching (`continue`) on
     * the home screen (TvHome) — cards as src/tv/tvHome.ts makes them. Done in
     * the background; nothing on a phone.
     */
    @PluginMethod
    public void publishTvHome(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", TvHome.available(getContext()));
        try {
            TvHome.publishAsync(getContext(), call.getArray("picks", null), call.getArray("continue", null), call.getString("api"));
        } catch (RuntimeException e) {
            result.put("available", false);
        }
        call.resolve(result);
    }

    /**
     * The link the app was opened with (a card on the TV's home screen, a
     * shared title), once: taken, it's gone, so a page rebuilt later (a
     * renderer ended for memory) doesn't open it again. Links that come while
     * the app is open arrive as Capacitor's `appUrlOpen` instead.
     */
    @PluginMethod
    public void takeLaunchLink(PluginCall call) {
        JSObject result = new JSObject();
        Activity activity = getActivity();
        Intent intent = activity != null ? activity.getIntent() : null;
        if (intent != null && Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            result.put("url", intent.getData().toString());
            activity.setIntent(new Intent(Intent.ACTION_MAIN).setClass(activity, MainActivity.class));
        }
        call.resolve(result);
    }

    @Override
    protected void handleOnDestroy() {
        if (fileServer != null) fileServer.stop();
        if (rdServer != null) rdServer.stop();
        super.handleOnDestroy();
    }
}
