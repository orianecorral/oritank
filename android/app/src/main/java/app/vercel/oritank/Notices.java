package app.vercel.oritank;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONObject;

/** The banner as Android shows it, and the alert at the end of the rest. */
final class Notices {
    static final int WORKOUT = 1;
    private static final int ALERT = 2;
    private static final int RED = 0xFFD60A02;

    /** This phone was asked for a Live Update and did not make it one. */
    private static boolean refused;

    private Notices() {}

    static void show(Context context, Banner banner) {
        manager(context).notify(WORKOUT, build(context, banner));
        checkLive(context);
    }

    /**
     * Android 16 can pin the banner on top of the shade and the lock screen, with the rest in the
     * status bar (a "Live Update"). It wants its own layout, so without it ours is better.
     */
    private static boolean live(Context context) {
        return Build.VERSION.SDK_INT >= 36 && !refused && manager(context).canPostPromotedNotifications();
    }

    /** A maker may have rules of its own: look at what became of the banner once shown. */
    static void checkLive(Context context) {
        if (!live(context)) return;
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            Banner banner = Live.get(context).banner;
            if (!banner.running() || !live(context)) return;
            for (StatusBarNotification shown : manager(context).getActiveNotifications()) {
                if (shown.getId() != WORKOUT || (shown.getNotification().flags & Notification.FLAG_PROMOTED_ONGOING) != 0) continue;
                refused = true;
                manager(context).notify(WORKOUT, build(context, banner));
            }
        }, 1000);
    }

    static void clear(Context context) {
        manager(context).cancelAll();
    }

    static Notification build(Context context, Banner banner) {
        long now = System.currentTimeMillis();
        JSONObject step = banner.current();
        boolean resting = step != null && banner.resting(now);
        String name = step == null ? banner.label("finished") : step.optString("name");
        String line = step == null ? banner.label("open") : step.optString("line");
        String title = resting ? banner.label("rest") : name;
        String text = resting ? name + " · " + line : line;
        Notification.Builder out = builder(context, "workout", context.getString(R.string.channel_workout), NotificationManager.IMPORTANCE_DEFAULT)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setShowWhen(false)
            .setContentTitle(title)
            .setContentText(text);
        if (Build.VERSION.SDK_INT >= 31) out.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);

        if (resting) {
            out.addAction(button(context, ActionReceiver.LESS, null, banner.label("less")));
            out.addAction(button(context, ActionReceiver.MORE, null, banner.label("more")));
            out.addAction(button(context, ActionReceiver.SKIP, null, banner.label("skip")));
        } else if (step != null && step.optBoolean("tickable")) {
            out.addAction(button(context, ActionReceiver.DONE, step.optString("id"), banner.label("done")));
        }

        if (live(context)) {
            Bundle ask = new Bundle();
            ask.putBoolean("android.requestPromotedOngoing", true); // named in the SDK from 36.1 on
            out.addExtras(ask).setStyle(new Notification.BigTextStyle().bigText(text));
            if (resting) out.setWhen(banner.restEnd()).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true);
            return out.build();
        }

        long end = resting ? SystemClock.elapsedRealtime() + banner.restEnd() - now : 0;
        RemoteViews small = view(context, title, text, end);
        if (!resting && step != null && step.optBoolean("tickable")) {
            // Within reach without unfolding the banner, which has its own button.
            small.setViewVisibility(R.id.tick, View.VISIBLE);
            small.setContentDescription(R.id.tick, banner.label("done"));
            small.setOnClickPendingIntent(R.id.tick, tap(context, ActionReceiver.DONE, step.optString("id")));
        }
        return out.setStyle(new Notification.DecoratedCustomViewStyle())
            .setCustomContentView(small)
            .setCustomBigContentView(view(context, title, text, end))
            .build();
    }

    private static RemoteViews view(Context context, String title, String text, long end) {
        RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.banner);
        view.setTextViewText(R.id.title, title);
        view.setTextViewText(R.id.text, text);
        if (end > 0) {
            view.setViewVisibility(R.id.timer, View.VISIBLE);
            view.setChronometer(R.id.timer, end, null, true);
            view.setChronometerCountDown(R.id.timer, true);
        }
        return view;
    }

    static void alert(Context context, Banner banner) {
        JSONObject step = banner.current();
        if (step == null) return;
        Notification.Builder out = builder(context, "alert", context.getString(R.string.channel_alert), NotificationManager.IMPORTANCE_HIGH)
            .setCategory(Notification.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setTimeoutAfter(20_000)
            .setContentTitle(banner.label("over"))
            .setContentText(step.optString("name") + " · " + step.optString("line"));
        manager(context).notify(ALERT, out.build());
    }

    private static Notification.Builder builder(Context context, String channel, String name, int importance) {
        NotificationChannel made = new NotificationChannel(channel, name, importance);
        made.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        made.setShowBadge(false);
        if (importance == NotificationManager.IMPORTANCE_HIGH) {
            made.setVibrationPattern(new long[] {0, 250, 120, 250, 120, 400});
        } else {
            made.setSound(null, null); // on top with the ones that sound, but silent
            made.enableVibration(false);
        }
        manager(context).createNotificationChannel(made);
        Intent open = new Intent(context, LaunchActivity.class)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        return new Notification.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_bar)
            .setColor(RED)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE));
    }

    private static Notification.Action button(Context context, String action, String id, String label) {
        return new Notification.Action.Builder((Icon) null, label, tap(context, action, id)).build();
    }

    private static PendingIntent tap(Context context, String action, String id) {
        Intent intent = new Intent(context, ActionReceiver.class)
            .setAction(action)
            .putExtra("id", id)
            .addFlags(Intent.FLAG_RECEIVER_FOREGROUND); // answers at once
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static NotificationManager manager(Context context) {
        return context.getSystemService(NotificationManager.class);
    }
}
