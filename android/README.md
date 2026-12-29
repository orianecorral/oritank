# The Android app

A thin shell: it opens https://oritank.vercel.app full screen in Chrome (a Trusted Web Activity), so it shares Chrome's data for the site, works offline like the web app, and follows every deployment without a new install. Its own part is the **banner**: the running Workout as a notification, with the next set, the rest countdown and their buttons, on the lock screen too.

## How the banner works

- The page sends a *plan*: the steps of the Workout, what each asks for and the rest after it (`frontend/src/banner/plan.ts`).
- A tap adds an *event*, written on the phone first (`Banner.java`, `Live.java`). The banner goes on alone, since Android puts the page to sleep.
- When the page is awake it writes the events down at the time of the tap (`frontend/src/banner/apply.ts`) and says so with the next plan (`acked`). Until then the app keeps them.
- Every word shown comes from the page, so wording and languages change without a new install.
- From Android 16 on it asks to be a Live Update: pinned on top of the shade and the lock screen, with the rest in the status bar. Android allows no custom layout there, so a phone that refuses gets ours back (`Notices.checkLive`). The first Android 16 (API 36.0) has no Live Updates on screen: try them on a 36.1 image.
- When Android stops the app, the service brings the banner back. The page left open has lost its wire for good, so it is closed while out of sight (`Live.closeDeadPage`).

Chrome hands the page a port only for the app named in `frontend/public/.well-known/assetlinks.json`, by its signing certificate.

## Build

JDK 17 and the Android SDK (platform 36), with its path in `local.properties` (`sdk.dir=…`).

```sh
./gradlew testDebugUnitTest
ORITANK_KEYSTORE_PROPERTIES=/path/to/keystore.properties ./gradlew assembleRelease
```

The key is never in the repository. `keystore.properties` holds `storeFile`, `storePassword` and `keyAlias`. A new key means a new fingerprint in `assetlinks.json` and a reinstall of the app; no training data is lost, since Chrome holds it.

To release: raise `versionCode`, `versionName` and `SHELL_VERSION` (`frontend/src/banner/shell.ts`), then attach the file as `oritank.apk` to a GitHub release, **before** the site is deployed. Settings then offers it to older versions.

## Try it against a local oritank

`assembleDebug -Porigin=http://localhost:4173`, then `adb reverse tcp:4173 tcp:4173`, and tell Chrome to skip the certificate check: put `chrome --disable-digital-asset-link-verification-for-url=http://localhost:4173` in `/data/local/tmp/chrome-command-line` and run `adb shell am set-debug-app --persistent com.android.chrome`.
