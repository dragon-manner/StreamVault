package site.streamvault.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import androidx.core.content.ContextCompat;
import androidx.tvprovider.media.tv.PreviewChannel;
import androidx.tvprovider.media.tv.PreviewChannelHelper;
import androidx.tvprovider.media.tv.PreviewProgram;
import androidx.tvprovider.media.tv.TvContractCompat;
import androidx.tvprovider.media.tv.WatchNextProgram;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * StreamVault on the TV's own home screen, through Android's TV provider:
 *
 *   - A channel of the app's own, "StreamVault": picks for the viewer (Home's
 *     first personal row), or what's trending for someone not signed in. It's
 *     the app's first channel, so Android TV's home screen shows it as a row
 *     without the viewer adding it — filled at install, before the app is
 *     ever opened (TvHomeReceiver: the launcher asks with INITIALIZE_PROGRAMS).
 *     Google TV's home shows no app's channels; launchers such as Projectivy
 *     do.
 *   - Watch Next — Android TV's "Play Next" row, Google TV's "Continue
 *     watching" where Google TV takes an app's (it may not for an app from
 *     outside the Play Store): what the viewer is part-way through.
 *
 * Every card opens the app on the player (a stream-vault.site/watch/… link
 * with play=1, handled in src/auth/AppAuthProvider.tsx), so OK on a card
 * plays the film. The page sends what to show whenever Home has loaded
 * (src/tv/tvHome.ts → SvNativePlugin.publishTvHome). A card the viewer
 * removes stays removed until they watch that title again.
 */
final class TvHome {
    private static final String TAG = "SvTvHome";
    private static final String PREFS = "sv-tv-home";
    private static final String KEY_CHANNEL = "channel";
    private static final String KEY_API = "api";
    /** Cards the viewer removed: key -> when. */
    private static final String KEY_DISMISSED = "dismissed";
    private static final String DEFAULT_API = "https://streamvault-backend-bq9p.onrender.com";
    private static final String SITE = "https://stream-vault.site";
    private static final String CHANNEL_ID = "picks";
    private static final int MAX_PICKS = 20;
    private static final int MAX_WATCH_NEXT = 12;

    private static final ExecutorService worker = Executors.newSingleThreadExecutor();

    private TvHome() {}

    /** The TV provider is there: a TV on Android 8 or later. */
    static boolean available(Context context) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && MainActivity.isTv(context);
    }

    /** A title on a card: what the page sends, or what the install-time fill read from the backend. */
    static final class Card {
        String key;
        boolean movie;
        String title;
        String description;
        String poster;
        String backdrop;
        String year;
        String url;
        // Watch Next only
        double progress;
        long durationMs;
        long watchedAt;
        int season;
        int episode;
        String episodeTitle;

        static Card fromJson(JSONObject o) {
            Card c = new Card();
            c.key = o.optString("key", "");
            c.movie = !"tv".equals(o.optString("type"));
            c.title = o.optString("title", "");
            c.description = o.optString("description", "");
            c.poster = o.optString("poster", "");
            c.backdrop = o.optString("backdrop", "");
            c.year = o.optString("year", "");
            c.url = o.optString("url", "");
            c.progress = o.optDouble("progress", 0);
            c.durationMs = o.optLong("durationMs", 0);
            c.watchedAt = o.optLong("watchedAt", 0);
            c.season = o.optInt("season", 0);
            c.episode = o.optInt("episode", 0);
            c.episodeTitle = o.optString("episodeTitle", "");
            return c;
        }

        boolean usable() {
            return !key.isEmpty() && !title.isEmpty() && url.startsWith(SITE + "/") && (!backdrop.isEmpty() || !poster.isEmpty());
        }
    }

    /** What the page sends: `picks` for the channel, `continue` for Watch Next (null leaves that one as it is). */
    static void publishAsync(Context context, JSONArray picks, JSONArray continuing, String api) {
        if (!available(context)) return;
        Context app = context.getApplicationContext();
        worker.execute(() -> {
            try {
                if (api != null && api.startsWith("https://")) prefs(app).edit().putString(KEY_API, api).apply();
                if (picks != null) publishPicks(app, cards(picks));
                if (continuing != null) publishWatchNext(app, cards(continuing));
            } catch (RuntimeException e) {
                // The provider can refuse (a launcher without it, permissions revoked): the app works on without it
                Log.w(TAG, "Couldn't update the home screen", e);
            }
        });
    }

    /** Installed (or the launcher's data cleared): fill the channel with what's trending, before the app is opened. */
    static void fillAtInstall(Context context, Runnable done) {
        if (!available(context)) {
            done.run();
            return;
        }
        Context app = context.getApplicationContext();
        worker.execute(() -> {
            try {
                List<Card> trending = fetchTrending(prefs(app).getString(KEY_API, DEFAULT_API));
                if (!trending.isEmpty()) publishPicks(app, trending);
                else ensureChannel(app);
            } catch (RuntimeException e) {
                Log.w(TAG, "Couldn't fill the home screen", e);
            } finally {
                done.run();
            }
        });
    }

    /** The viewer removed a card from the home screen: keep it off until they watch that title again. */
    static void dismissed(Context context, long programId, boolean watchNext) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        Context app = context.getApplicationContext();
        worker.execute(() -> {
            try {
                PreviewChannelHelper helper = new PreviewChannelHelper(app);
                String key = null;
                if (watchNext) {
                    WatchNextProgram program = helper.getWatchNextProgram(programId);
                    if (program != null) key = program.getInternalProviderId();
                    app.getContentResolver().delete(TvContractCompat.buildWatchNextProgramUri(programId), null, null);
                } else {
                    PreviewProgram program = helper.getPreviewProgram(programId);
                    if (program != null) key = program.getInternalProviderId();
                    helper.deletePreviewProgram(programId);
                }
                if (key != null) {
                    JSONObject gone = dismissedKeys(app);
                    gone.put(key, System.currentTimeMillis());
                    prefs(app).edit().putString(KEY_DISMISSED, gone.toString()).apply();
                }
            } catch (RuntimeException | JSONException e) {
                Log.w(TAG, "Couldn't note a removed card", e);
            }
        });
    }

    // -----------------------------------------------------------------------
    // The channel
    // -----------------------------------------------------------------------

    private static void publishPicks(Context context, List<Card> picks) {
        long channelId = ensureChannel(context);
        if (channelId < 0) return;
        PreviewChannelHelper helper = new PreviewChannelHelper(context);
        JSONObject gone = dismissedKeys(context);
        // What's there now, by key: kept cards are updated in place (no flicker), the rest removed
        Map<String, Long> existing = new HashMap<>();
        try (Cursor cursor = context.getContentResolver().query(
                TvContractCompat.buildPreviewProgramsUriForChannel(channelId), PreviewProgram.PROJECTION, null, null, null)) {
            while (cursor != null && cursor.moveToNext()) {
                PreviewProgram p = PreviewProgram.fromCursor(cursor);
                existing.put(p.getInternalProviderId(), p.getId());
            }
        }
        Set<String> wanted = new HashSet<>();
        int weight = MAX_PICKS;
        for (Card card : picks) {
            if (wanted.size() >= MAX_PICKS) break;
            if (!card.usable() || gone.has(card.key) || !wanted.add(card.key)) continue;
            PreviewProgram program = previewProgram(context, channelId, card, weight--);
            Long id = existing.get(card.key);
            if (id != null) helper.updatePreviewProgram(id, program);
            else helper.publishPreviewProgram(program);
        }
        for (Map.Entry<String, Long> e : existing.entrySet()) {
            if (!wanted.contains(e.getKey())) helper.deletePreviewProgram(e.getValue());
        }
        Log.i(TAG, "StreamVault's row: " + wanted.size() + " cards (channel " + channelId + ")");
    }

    /** The app's channel, made the first time (and again if it was deleted): the default one, shown without asking. */
    private static long ensureChannel(Context context) {
        SharedPreferences prefs = prefs(context);
        PreviewChannelHelper helper = new PreviewChannelHelper(context);
        long id = prefs.getLong(KEY_CHANNEL, -1);
        if (id >= 0) {
            try {
                if (helper.getPreviewChannel(id) != null) return id;
            } catch (RuntimeException e) {
                // Gone with the launcher's data: make it again
            }
        }
        Intent open = new Intent(context, MainActivity.class).setAction(Intent.ACTION_MAIN);
        PreviewChannel.Builder builder = new PreviewChannel.Builder()
            .setDisplayName("StreamVault")
            .setDescription("Picked for you on StreamVault")
            .setAppLinkIntent(open)
            .setInternalProviderId(CHANNEL_ID);
        Bitmap logo = logo(context);
        if (logo != null) builder.setLogo(logo);
        try {
            id = helper.publishDefaultChannel(builder.build());
        } catch (RuntimeException | java.io.IOException e) {
            Log.w(TAG, "Couldn't make the home screen channel", e);
            return -1;
        }
        prefs.edit().putLong(KEY_CHANNEL, id).apply();
        return id;
    }

    private static PreviewProgram previewProgram(Context context, long channelId, Card card, int weight) {
        PreviewProgram.Builder b = new PreviewProgram.Builder();
        b.setChannelId(channelId)
            .setType(card.movie ? TvContractCompat.PreviewPrograms.TYPE_MOVIE : TvContractCompat.PreviewPrograms.TYPE_TV_SERIES)
            .setTitle(card.title)
            .setDescription(card.description)
            .setInternalProviderId(card.key)
            .setWeight(weight)
            .setIntent(playIntent(context, card.url));
        if (!card.backdrop.isEmpty()) {
            b.setPosterArtUri(Uri.parse(card.backdrop)).setPosterArtAspectRatio(TvContractCompat.PreviewPrograms.ASPECT_RATIO_16_9);
        } else {
            b.setPosterArtUri(Uri.parse(card.poster)).setPosterArtAspectRatio(TvContractCompat.PreviewPrograms.ASPECT_RATIO_2_3);
        }
        if (!card.year.isEmpty()) b.setReleaseDate(card.year);
        return b.build();
    }

    // -----------------------------------------------------------------------
    // Watch Next
    // -----------------------------------------------------------------------

    private static void publishWatchNext(Context context, List<Card> continuing) {
        PreviewChannelHelper helper = new PreviewChannelHelper(context);
        JSONObject gone = dismissedKeys(context);
        Map<String, Long> existing = new HashMap<>();
        // Only this app's rows come back
        try (Cursor cursor = context.getContentResolver().query(
                TvContractCompat.WatchNextPrograms.CONTENT_URI, WatchNextProgram.PROJECTION, null, null, null)) {
            while (cursor != null && cursor.moveToNext()) {
                WatchNextProgram p = WatchNextProgram.fromCursor(cursor);
                existing.put(p.getInternalProviderId(), p.getId());
            }
        }
        Set<String> wanted = new HashSet<>();
        long now = System.currentTimeMillis();
        int order = 0;
        boolean dismissalsChanged = false;
        for (Card card : continuing) {
            if (wanted.size() >= MAX_WATCH_NEXT) break;
            if (!card.usable() || !wanted.add(card.key)) continue;
            // Removed by the viewer: back only once they've watched it since
            long removedAt = gone.optLong(card.key, 0);
            if (removedAt > 0) {
                if (card.watchedAt <= removedAt) {
                    wanted.remove(card.key);
                    continue;
                }
                gone.remove(card.key);
                dismissalsChanged = true;
            }
            // The list comes most recent first: keep that order on the home screen
            long engaged = card.watchedAt > 0 ? card.watchedAt : now - (order++) * 60_000L;
            WatchNextProgram program = watchNextProgram(context, card, engaged);
            Long id = existing.get(card.key);
            if (id != null) helper.updateWatchNextProgram(program, id);
            else helper.publishWatchNextProgram(program);
        }
        for (Map.Entry<String, Long> e : existing.entrySet()) {
            if (!wanted.contains(e.getKey())) {
                context.getContentResolver().delete(TvContractCompat.buildWatchNextProgramUri(e.getValue()), null, null);
            }
        }
        if (dismissalsChanged) prefs(context).edit().putString(KEY_DISMISSED, gone.toString()).apply();
        Log.i(TAG, "Continue watching: " + wanted.size() + " cards");
    }

    private static WatchNextProgram watchNextProgram(Context context, Card card, long engagedAt) {
        WatchNextProgram.Builder b = new WatchNextProgram.Builder();
        b.setWatchNextType(TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_CONTINUE)
            .setLastEngagementTimeUtcMillis(engagedAt)
            .setType(card.movie ? TvContractCompat.WatchNextPrograms.TYPE_MOVIE : TvContractCompat.WatchNextPrograms.TYPE_TV_EPISODE)
            .setTitle(card.title)
            .setDescription(card.description)
            .setInternalProviderId(card.key)
            .setIntent(playIntent(context, card.url));
        if (!card.backdrop.isEmpty()) {
            b.setPosterArtUri(Uri.parse(card.backdrop)).setPosterArtAspectRatio(TvContractCompat.WatchNextPrograms.ASPECT_RATIO_16_9);
        } else {
            b.setPosterArtUri(Uri.parse(card.poster)).setPosterArtAspectRatio(TvContractCompat.WatchNextPrograms.ASPECT_RATIO_2_3);
        }
        if (!card.movie) {
            if (card.season > 0) b.setSeasonNumber(card.season);
            if (card.episode > 0) b.setEpisodeNumber(card.episode);
            if (!card.episodeTitle.isEmpty()) b.setEpisodeTitle(card.episodeTitle);
        }
        // The progress bar under the card
        if (card.durationMs > 0 && card.progress > 0) {
            int duration = (int) Math.min(Integer.MAX_VALUE, card.durationMs);
            b.setDurationMillis(duration).setLastPlaybackPositionMillis((int) Math.min(duration, card.progress * duration));
        }
        return b.build();
    }

    // -----------------------------------------------------------------------

    /** A card's link, opened straight in the app (not offered to a browser). */
    private static Intent playIntent(Context context, String url) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse(url))
            .setClass(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private static List<Card> cards(JSONArray list) {
        List<Card> out = new ArrayList<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o != null) out.add(Card.fromJson(o));
        }
        return out;
    }

    /** Trending films and series, alternating — what a viewer not signed in sees first on Home. */
    private static List<Card> fetchTrending(String api) {
        List<Card> movies = trending(api, "movie");
        List<Card> series = trending(api, "tv");
        List<Card> out = new ArrayList<>();
        for (int i = 0; i < Math.max(movies.size(), series.size()); i++) {
            if (i < movies.size()) out.add(movies.get(i));
            if (i < series.size()) out.add(series.get(i));
        }
        return out;
    }

    private static List<Card> trending(String api, String type) {
        List<Card> out = new ArrayList<>();
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(api + "/tmdb/trending/" + type).openConnection();
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(30_000);
            if (conn.getResponseCode() != 200) return out;
            JSONArray results = new JSONObject(read(conn.getInputStream())).optJSONArray("results");
            if (results == null) return out;
            for (int i = 0; i < results.length() && out.size() < MAX_PICKS / 2; i++) {
                JSONObject r = results.optJSONObject(i);
                if (r == null || r.optInt("id", 0) <= 0) continue;
                Card c = new Card();
                c.movie = "movie".equals(type);
                c.key = type + ":" + r.optInt("id");
                c.title = r.optString(c.movie ? "title" : "name", "");
                c.description = r.optString("overview", "");
                String poster = r.optString("poster_path", "");
                String backdrop = r.optString("backdrop_path", "");
                c.poster = poster.startsWith("/") ? "https://image.tmdb.org/t/p/w342" + poster : "";
                c.backdrop = backdrop.startsWith("/") ? "https://image.tmdb.org/t/p/w780" + backdrop : "";
                String date = r.optString(c.movie ? "release_date" : "first_air_date", "");
                c.year = date.length() >= 4 ? date.substring(0, 4) : "";
                c.url = SITE + "/watch/" + type + "/" + r.optInt("id") + "?play=1";
                out.add(c);
            }
        } catch (java.io.IOException | JSONException e) {
            Log.w(TAG, "Couldn't read what's trending", e);
        } finally {
            if (conn != null) conn.disconnect();
        }
        return out;
    }

    private static String read(InputStream in) throws java.io.IOException {
        try (InputStream stream = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = stream.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    /** The app's icon, drawn square for the channel's logo (the launcher icon is adaptive: no plain bitmap to load). */
    private static Bitmap logo(Context context) {
        Drawable icon = ContextCompat.getDrawable(context, R.mipmap.ic_launcher);
        if (icon == null) return null;
        Bitmap bitmap = Bitmap.createBitmap(160, 160, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        icon.setBounds(0, 0, 160, 160);
        icon.draw(canvas);
        return bitmap;
    }

    private static JSONObject dismissedKeys(Context context) {
        try {
            return new JSONObject(prefs(context).getString(KEY_DISMISSED, "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
