package app.vercel.oritank;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.browser.customtabs.CustomTabsCallback;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/** The wire between this app and the page open in Chrome. */
final class PageLink {
    static final Uri ORIGIN = Uri.parse(BuildConfig.ORIGIN);
    private static final String CHROME = "com.android.chrome";
    private static PageLink instance;

    private final Context context;
    private final Handler main = new Handler(Looper.getMainLooper());
    private CustomTabsServiceConnection connection;
    private CustomTabsSession session;
    private boolean ready;

    static PageLink get(Context context) {
        if (instance == null) instance = new PageLink(context.getApplicationContext());
        return instance;
    }

    private PageLink(Context context) {
        this.context = context;
    }

    /** The browser that holds the Athlete's data: Chrome, else the phone's default. Null: none can. */
    static String browser(Context context) {
        try {
            if (context.getPackageManager().getApplicationInfo(CHROME, 0).enabled) return CHROME;
        } catch (PackageManager.NameNotFoundException e) {
            // Fall back to the default one.
        }
        return CustomTabsClient.getPackageName(context, null);
    }

    void withSession(String browser, Consumer<CustomTabsSession> then) {
        if (session != null) {
            then.accept(session);
            return;
        }
        if (connection != null) context.unbindService(connection);
        connection = new CustomTabsServiceConnection() {
            @Override
            public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
                client.warmup(0);
                session = client.newSession(callback);
                then.accept(session);
            }

            @Override
            public void onServiceDisconnected(ComponentName name) {
                session = null;
                ready = false;
            }
        };
        if (!CustomTabsClient.bindCustomTabsService(context, browser, connection)) then.accept(null);
    }

    boolean connected() {
        return session != null;
    }

    private final CustomTabsCallback callback = new CustomTabsCallback() {
        @Override
        public void onNavigationEvent(int event, Bundle extras) {
            main.post(() -> {
                if (event != NAVIGATION_FINISHED || session == null) return;
                ready = false; // a page just loaded has no wire yet
                ask(0);
            });
        }

        @Override
        public void onMessageChannelReady(Bundle extras) {
            main.post(() -> {
                ready = true;
                Log.i(Live.TAG, "wire ready");
                send("hello");
            });
        }

        @Override
        public void onPostMessage(String message, Bundle extras) {
            main.post(() -> Live.get(context).onPageMessage(message));
        }
    };

    /** Chrome drops the wire of a page it reloads, and may miss the first request for a new one. */
    private void ask(int tries) {
        if (ready || session == null || tries > 10) return;
        boolean asked = session.requestPostMessageChannel(ORIGIN, ORIGIN, new Bundle());
        Log.i(Live.TAG, "wire asked: " + asked + " " + tries);
        main.postDelayed(() -> ask(tries + 1), 1500);
    }

    void sendEvents() {
        send("events");
    }

    private void send(String type) {
        if (!ready || session == null) return;
        try {
            JSONObject message = new JSONObject()
                .put("app", "oritank")
                .put("type", type)
                .put("version", BuildConfig.VERSION_CODE)
                .put("events", Live.get(context).banner.events());
            int result = session.postMessage(message.toString(), null);
            Log.i(Live.TAG, type + " sent: " + result);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
