# Deploying oritank

One Vercel project serves the PWA and the API on one domain, in Frankfurt; Postgres is on Neon, also in
Frankfurt. The choice and its limits are explained in [research/free-hosting.md](research/free-hosting.md).

[vercel.json](../vercel.json) holds the setup: `/api/*` goes to FastAPI, everything else to the built
frontend. Only `main` deploys; other branches do not create previews, so they can never reach real data.

## First deployment

1. From `backend/`, with `ORITANK_DATABASE_URL` set in the shell to Neon's **direct** link (no `-pooler`
   in the host name; a `postgresql://` link works as is):

   ```sh
   uv run oritank migrate
   uv run oritank create-account --email you@example.com
   ```

2. In Vercel, import the GitHub repository, keep the root directory at the repository root, and add
   `ORITANK_DATABASE_URL` for **Production** only.
3. Deploy, then open `/api/health` and a deep link such as `/progress`, and sign in.

Leave `ORITANK_COOKIE_SECURE` unset: secure cookies are the default.

## Password reset e-mails

Add these in Vercel for **Production** only, then redeploy:

| Variable | Value |
| --- | --- |
| `ORITANK_PUBLIC_URL` | the app's address, such as `https://example.vercel.app` |
| `ORITANK_SMTP_HOST`, `ORITANK_SMTP_PORT` | the provider's server; port `465` (TLS) or `587` (STARTTLS) |
| `ORITANK_SMTP_USER`, `ORITANK_SMTP_PASSWORD` | its credentials |
| `ORITANK_MAIL_FROM` | the sender, such as `oritank <app@example.com>` |

Any SMTP provider works. Until they are set, "Mot de passe oublié ?" says that e-mail isn't configured.

## Music in Gym Mode (Spotify)

Optional, and absent from the app until it is set. In the [Spotify dashboard](https://developer.spotify.com/dashboard)
(its owner needs Premium), create an app with the **Web API** and the redirect URI
`https://<the app's address>/spotify`. Its **Client ID** is public and goes in `VITE_SPOTIFY_CLIENT_ID`, read when
the frontend is built: in `frontend/.env.production` or in Vercel. The Client Secret is not used: never store it.

Under **User Management**, add each person who may use it, five at most. Everybody signs in again every six months.

## Watch data (Garmin)

Nothing to set up on the server. The owner creates a [personal key](https://connect.garmin.com/app/settings/personalApiToken)
in Garmin Connect and pastes it in the app's Settings. The key stays on that phone, which sends it with each refresh;
the server uses it without storing it. Garmin gives these keys for personal use only, so **only the owner sees this
setting**. A key lasts a year at most, and creating one replaces the one before.

To paste it nowhere, set it on the server instead: `ORITANK_GARMIN_API_KEY` in Vercel, marked **Sensitive**, for
Production, then redeploy. Every device where the owner signs in then reads the watch. Replacing the key means changing
the variable and redeploying; erasing the measures stops the reading on that device only, so remove the variable to stop
for good.

What comes back (sleep, resting heart rate, Body Battery, steps, heart rate during Workouts) is stored in the database like
the training. Settings can erase it everywhere.

## A Program from Google Drive

Optional, and absent from the app until it is set. In the [Google Cloud console](https://console.cloud.google.com), free:

1. Create a project, then enable the **Google Drive API** and the **Google Picker API**.
2. Under **Google Auth Platform**, choose the audience **External**, add the scope `.../auth/drive.file` only, and
   **publish the app** ("In production"): while it is in testing, Google signs everybody out after seven days.
   Google first asks for a homepage (the app's address) and a privacy policy (the same address with `/privacy`).
3. Create a client of type **Web application** with the redirect URI `https://<the app's address>/drive`.
4. Set `ORITANK_GOOGLE_CLIENT_ID` and `ORITANK_GOOGLE_CLIENT_SECRET` in Vercel for the API, then redeploy. The secret
   goes nowhere else.

Each person picks one file at Google; the app can only access that file, and only reads it. Their permission stays on
their phone, which sends it with each check; the server uses it without storing it.

## Later changes

- A merge to `main` deploys by itself, **migrations and Exercise Catalog included**: the API's build runs
  `oritank migrate` (see [release.py](../backend/src/oritank/release.py)). If it fails, the deployment
  fails and the version already online stays, on an unchanged database.
- All migrations run in one transaction, which is rolled back if any table would lose rows. For one that
  is meant to delete, run `uv run oritank migrate --allow-loss` from a PC before merging.
- The old version keeps running on the new schema for a minute or two, so **a migration must suit both**:
  add nullable columns or columns with a server default, and drop or rename in a later release.

## Limits to know

- **Lift Videos** need an S3-compatible bucket (`ORITANK_VIDEO_STORAGE=s3` and the `ORITANK_S3_*` values).
  Without one they cannot be uploaded: Vercel keeps no files.
- **Request bodies over 4.5 MB** are refused by Vercel. Import a larger Hevy file once from a PC, running
  the app locally against the Neon database.
- **Backups:** Neon Free keeps 6 hours of history only. Dump the database regularly and test a restore.
- After a restore or a move to another database, sign out and back in on every device, once everything
  on it has synced.
