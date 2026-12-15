package site.streamvault.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.tvprovider.media.tv.TvContractCompat;

/**
 * What the TV's home screen tells the app (TvHome):
 *   - INITIALIZE_PROGRAMS: the app was just installed (or the launcher's data
 *     cleared) — fill the channel now, so StreamVault's row is on the home
 *     screen before the app is ever opened;
 *   - a card removed by the viewer: it stays off.
 */
public class TvHomeReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (action == null) return;
        switch (action) {
            case TvContractCompat.ACTION_INITIALIZE_PROGRAMS: {
                PendingResult pending = goAsync();
                TvHome.fillAtInstall(context, pending::finish);
                break;
            }
            case TvContractCompat.ACTION_PREVIEW_PROGRAM_BROWSABLE_DISABLED: {
                long id = intent.getLongExtra(TvContractCompat.EXTRA_PREVIEW_PROGRAM_ID, -1);
                if (id >= 0) TvHome.dismissed(context, id, false);
                break;
            }
            case TvContractCompat.ACTION_WATCH_NEXT_PROGRAM_BROWSABLE_DISABLED: {
                long id = intent.getLongExtra(TvContractCompat.EXTRA_WATCH_NEXT_PROGRAM_ID, -1);
                if (id >= 0) TvHome.dismissed(context, id, true);
                break;
            }
            default:
                break;
        }
    }
}
