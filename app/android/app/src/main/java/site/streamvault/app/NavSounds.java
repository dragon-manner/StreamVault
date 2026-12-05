package site.streamvault.app;

import android.content.Context;
import android.media.AudioManager;

/**
 * The TV's own navigation sounds — the tick every TV app makes when the
 * remote moves the focus, and the click of OK. Played through the volume
 * form of AudioManager.playSoundEffect, which plays even where the TV's
 * "system sounds" setting is off (the web view's remote navigation is
 * StreamVault's own, so Android never plays them for it). The TV app asks
 * for them from tvRemote.ts (SvNativePlugin.navSound) and PlayerActivity.
 */
final class NavSounds {
    static final int UP = 0;
    static final int DOWN = 1;
    static final int LEFT = 2;
    static final int RIGHT = 3;
    static final int SELECT = 4;

    /** The system's own level for interface sounds (AudioService: a negative volume means its default). */
    private static final float DEFAULT_VOLUME = -1f;

    private NavSounds() {}

    static void play(Context context, int kind) {
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) return;
        int effect;
        switch (kind) {
            case UP: effect = AudioManager.FX_FOCUS_NAVIGATION_UP; break;
            case DOWN: effect = AudioManager.FX_FOCUS_NAVIGATION_DOWN; break;
            case LEFT: effect = AudioManager.FX_FOCUS_NAVIGATION_LEFT; break;
            case RIGHT: effect = AudioManager.FX_FOCUS_NAVIGATION_RIGHT; break;
            default: effect = AudioManager.FX_KEY_CLICK; break;
        }
        try {
            audio.playSoundEffect(effect, DEFAULT_VOLUME);
        } catch (RuntimeException e) {
            // No sound is no reason to stop
        }
    }

    static int forName(String name) {
        if (name == null) return SELECT;
        switch (name) {
            case "up": return UP;
            case "down": return DOWN;
            case "left": return LEFT;
            case "right": return RIGHT;
            default: return SELECT;
        }
    }
}
