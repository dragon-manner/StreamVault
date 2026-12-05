package site.streamvault.app;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Why the app last closed when nobody closed it — for a TV, where there's
 * no log to read. A crash in Java (the relay, the player) is written down
 * before Android ends the app; the web view's renderer dying is noted by
 * MainActivity; and on Android 11+ Android itself says why the process
 * ended (out of memory, a crash in native code, a hang). The app asks once
 * at start (SvNativePlugin.diagnostics) and shows the reason, so the viewer
 * can pass it on.
 */
final class Diagnostics {
    private static final String TAG = "SvDiagnostics";
    private static final String PREFS = "sv-diagnostics";
    private static final String KEY_CRASH = "crash";
    private static final String KEY_EVENT = "event";
    private static final String KEY_SEEN_EXIT = "seenExitAt";

    private Diagnostics() {}

    /** Write down any uncaught Java crash, then let Android end the app as it would. */
    static void install(Context context) {
        Context app = context.getApplicationContext();
        Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        if (previous instanceof Recorder) return;
        Thread.setDefaultUncaughtExceptionHandler(new Recorder(app, previous));
    }

    /** Something worth knowing that didn't end the app (the renderer replaced, the relay short of memory). */
    static void note(Context context, String what) {
        Log.w(TAG, what);
        prefs(context).edit().putString(KEY_EVENT, stamp() + " " + what).apply();
    }

    /**
     * What happened since the last ask: the Java crash written down, the last
     * event, and Android's own reason when the process ended abnormally. Each
     * is reported once.
     */
    static String takeReport(Context context) {
        SharedPreferences prefs = prefs(context);
        StringBuilder out = new StringBuilder();
        String crash = prefs.getString(KEY_CRASH, null);
        if (crash != null) out.append(crash);
        String event = prefs.getString(KEY_EVENT, null);
        if (event != null) {
            if (out.length() > 0) out.append('\n');
            out.append(event);
        }
        String exit = lastAbnormalExit(context, prefs);
        if (exit != null) {
            if (out.length() > 0) out.append('\n');
            out.append(exit);
        }
        prefs.edit().remove(KEY_CRASH).remove(KEY_EVENT).apply();
        return out.length() == 0 ? null : out.toString();
    }

    private static String lastAbnormalExit(Context context, SharedPreferences prefs) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null;
        try {
            ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            if (am == null) return null;
            List<ApplicationExitInfo> exits = am.getHistoricalProcessExitReasons(context.getPackageName(), 0, 1);
            if (exits.isEmpty()) return null;
            ApplicationExitInfo exit = exits.get(0);
            long seen = prefs.getLong(KEY_SEEN_EXIT, 0);
            if (exit.getTimestamp() <= seen) return null;
            prefs.edit().putLong(KEY_SEEN_EXIT, exit.getTimestamp()).apply();
            String reason;
            switch (exit.getReason()) {
                case ApplicationExitInfo.REASON_CRASH: reason = "crash"; break;
                case ApplicationExitInfo.REASON_CRASH_NATIVE: reason = "crash in native code"; break;
                case ApplicationExitInfo.REASON_LOW_MEMORY: reason = "closed by Android: out of memory"; break;
                case ApplicationExitInfo.REASON_ANR: reason = "not responding"; break;
                case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE: reason = "closed by Android: too many resources"; break;
                case ApplicationExitInfo.REASON_INITIALIZATION_FAILURE: reason = "failed to start"; break;
                case ApplicationExitInfo.REASON_SIGNALED: reason = "ended by a signal"; break;
                default: return null; // the viewer or Android closed it normally
            }
            String description = exit.getDescription();
            long pssMb = exit.getPss() / 1024;
            return stamp(exit.getTimestamp()) + " Android: " + reason
                + (description == null || description.isEmpty() ? "" : " (" + description + ")")
                + (pssMb > 0 ? ", " + pssMb + " MB in use" : "");
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String stamp() {
        return stamp(System.currentTimeMillis());
    }

    private static String stamp(long at) {
        return new SimpleDateFormat("d MMM HH:mm", Locale.ENGLISH).format(new Date(at));
    }

    private static final class Recorder implements Thread.UncaughtExceptionHandler {
        private final Context context;
        private final Thread.UncaughtExceptionHandler previous;

        Recorder(Context context, Thread.UncaughtExceptionHandler previous) {
            this.context = context;
            this.previous = previous;
        }

        @Override
        public void uncaughtException(Thread thread, Throwable error) {
            try {
                StringBuilder line = new StringBuilder(stamp()).append(" crash in ").append(thread.getName()).append(": ")
                    .append(error.getClass().getSimpleName());
                if (error.getMessage() != null) line.append(": ").append(error.getMessage());
                int frames = 0;
                for (StackTraceElement frame : error.getStackTrace()) {
                    if (frames++ >= 4) break;
                    line.append(" at ").append(frame.getClassName().replace("site.streamvault.app.", "")).append('.').append(frame.getMethodName())
                        .append(':').append(frame.getLineNumber());
                }
                // commit(), not apply(): the process ends right after
                prefs(context).edit().putString(KEY_CRASH, line.toString()).commit();
            } catch (Throwable ignored) {
                // Never stand in the way of the crash itself
            }
            if (previous != null) previous.uncaughtException(thread, error);
        }
    }
}
