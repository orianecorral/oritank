package app.vercel.oritank;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

/** Wakes the phone at the end of the rest, even locked in a pocket. */
final class RestAlarm {
    private RestAlarm() {}

    static void set(Context context, Banner banner) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        Intent over = new Intent(context, ActionReceiver.class).setAction(ActionReceiver.OVER).addFlags(Intent.FLAG_RECEIVER_FOREGROUND);
        PendingIntent end = PendingIntent.getBroadcast(context, 0, over, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        alarms.cancel(end);
        if (!banner.running() || !banner.resting(System.currentTimeMillis())) return;
        try {
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, banner.restEnd(), end);
        } catch (SecurityException e) {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, banner.restEnd(), end); // Android 12, permission taken away
        }
    }
}
