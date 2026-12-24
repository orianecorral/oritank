package app.vercel.oritank;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.widget.Toast;
import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.trusted.TrustedWebActivityIntentBuilder;

/** Opens oritank full screen in Chrome, with the same data as in the browser. */
public class LaunchActivity extends Activity {
    private boolean opened;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (!isTaskRoot()) {
            // Opened from the installer, then from its icon: Android stacks a second one on the page.
            finish();
            return;
        }
        opened = state != null && state.getBoolean("opened") && PageLink.get(this).connected();
        if (opened) return;
        if (Build.VERSION.SDK_INT >= 33 && state == null
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
        } else {
            open();
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        open(); // whatever the answer: oritank works without the banner
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("opened", opened);
        super.onSaveInstanceState(state);
    }

    /** Back from the page: leave, there is nothing to see here. */
    @Override
    protected void onRestart() {
        super.onRestart();
        if (opened) finish();
    }

    private void open() {
        if (opened) return;
        String browser = PageLink.browser(this);
        if (browser == null) {
            Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        PageLink.get(this).withSession(browser, session -> {
            if (opened || isFinishing()) return;
            opened = true;
            Uri page = PageLink.ORIGIN.buildUpon().path(Live.get(this).banner.path()).build();
            if (session == null) {
                startActivity(new Intent(Intent.ACTION_VIEW, page).setPackage(browser));
                return;
            }
            int paper = getColor(R.color.paper);
            CustomTabColorSchemeParams colors = new CustomTabColorSchemeParams.Builder()
                .setToolbarColor(paper).setNavigationBarColor(paper).build();
            new TrustedWebActivityIntentBuilder(page)
                .setDefaultColorSchemeParams(colors)
                .build(session)
                .launchTrustedWebActivity(this);
        });
    }
}
