package app.vercel.oritank;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import org.json.JSONException;
import org.json.JSONObject;

/** The one banner of this app, its copy on the phone, and what the page says. Main thread only. */
final class Live {
    static final String TAG = "oritank";
    private static Live instance;

    final Banner banner;
    /** The page is on screen: it sounds the end of the rest itself. */
    boolean pageVisible;
    private final Context context;
    private final SharedPreferences store;

    static Live get(Context context) {
        if (instance == null) instance = new Live(context.getApplicationContext());
        return instance;
    }

    private Live(Context context) {
        this.context = context;
        store = context.getSharedPreferences("banner", Context.MODE_PRIVATE);
        banner = new Banner(store.getString("plan", null), store.getString("events", null));
    }

    void onPageMessage(String text) {
        try {
            JSONObject message = new JSONObject(text);
            switch (message.optString("type")) {
                case "plan":
                    banner.receive(message.optJSONObject("plan"), message.optLong("acked"));
                    changed();
                    break;
                case "visible":
                    pageVisible = message.optBoolean("visible");
                    if (pageVisible) PageLink.get(context).sendEvents();
                    break;
                default:
            }
        } catch (JSONException e) {
            Log.w(TAG, "unreadable message");
        }
    }

    /**
     * After Android stopped this app, a page left open has lost its wire and Chrome gives it no
     * other. Out of sight, close it: it opens again where it was, wired, and holds nothing unsaved.
     */
    void closeDeadPage() {
        if (Build.VERSION.SDK_INT < 33 || PageLink.get(context).connected()) return;
        for (ActivityManager.AppTask task : context.getSystemService(ActivityManager.class).getAppTasks()) {
            if (!task.getTaskInfo().isVisible()) task.finishAndRemoveTask();
        }
    }

    void tapped(boolean moved) {
        if (!moved) return;
        changed();
        closeDeadPage();
        PageLink.get(context).sendEvents();
    }

    /** Write it down first: Android may stop this app at any time. */
    private void changed() {
        store.edit().putString("plan", banner.planJson()).putString("events", banner.eventsJson()).commit();
        RestAlarm.set(context, banner);
        Intent service = new Intent(context, WorkoutService.class);
        if (!banner.running()) {
            context.stopService(service);
            Notices.clear(context);
            return;
        }
        Notices.show(context, banner);
        if (WorkoutService.running) return;
        try {
            context.startForegroundService(service);
        } catch (IllegalStateException e) {
            Log.w(TAG, "no service from here; the banner shows without it");
        }
    }
}
