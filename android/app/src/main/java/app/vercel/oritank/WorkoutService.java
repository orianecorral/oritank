package app.vercel.oritank;

import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/** Keeps this app awake while a Workout runs, so the wire to the page holds. */
public class WorkoutService extends Service {
    static boolean running;

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        Banner banner = Live.get(this).banner;
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(Notices.WORKOUT, Notices.build(this, banner), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(Notices.WORKOUT, Notices.build(this, banner));
        }
        running = banner.running();
        Notices.checkLive(this);
        Live.get(this).closeDeadPage();
        if (!running) stopSelf();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
