package app.vercel.oritank;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The banner's buttons, and the end of the rest. */
public class ActionReceiver extends BroadcastReceiver {
    static final String DONE = "done";
    static final String LESS = "less";
    static final String MORE = "more";
    static final String SKIP = "skip";
    static final String OVER = "over";

    @Override
    public void onReceive(Context context, Intent intent) {
        Live live = Live.get(context);
        long now = System.currentTimeMillis();
        String action = intent.getAction() == null ? "" : intent.getAction();
        switch (action) {
            case DONE:
                live.tapped(live.banner.done(String.valueOf(intent.getStringExtra("id")), now));
                break;
            case LESS:
                live.tapped(live.banner.resize(-15, now));
                break;
            case MORE:
                live.tapped(live.banner.resize(15, now));
                break;
            case SKIP:
                live.tapped(live.banner.skip(now));
                break;
            case OVER:
                if (!live.banner.running() || live.banner.resting(now + 500)) return;
                Notices.show(context, live.banner);
                if (!live.pageVisible) Notices.alert(context, live.banner);
                break;
            default:
        }
    }
}
