# Free hosting for oritank

Researched 2026-12-18 from official docs, pricing pages and terms, all fetched that day. Page dates are given where the page shows one. Free plans change often: re-check before acting. Nothing was deployed or tested.

## 1. Answer

**Is Vercel good here? Yes, for the app. It does not solve the database or the backups.** Vercel's free Hobby plan runs FastAPI and the static PWA on one domain, in an EU region, and pauses instead of billing.

**Recommended: Vercel Hobby + Neon Free (Frankfurt) + Cloudflare R2 + a daily `pg_dump` to R2. Real cost: €0/month** while videos and dumps stay under 10 GB in total. Above that, R2 costs about $0.02 per GB per month.

**Runner-up: the same setup with Fly.io's Free plan in place of Vercel.** It runs the app as a normal server, with no 4.5 MB request cap. It needs a card, can bill you, and needs a Dockerfile.

**Does about €5/month buy something materially safer? Yes, but spend it on the database, not the host.** Neon Launch is pay-as-you-go with no minimum. It raises the restore window from 6 hours to as much as 7 days and adds scheduled snapshots. For this app I estimate about $2/month (section 4). The free setup is good enough only if the daily dump is running and a restore has been tested.

## 2. Comparison

### App host (API + static files)

| Option | Free today? | Card? | Idle / cold start | EU region | At the limit | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **Vercel Hobby** | Yes, personal use only | Not confirmed (no card step found) | Scales to zero; Python cold start not published | Paris, Frankfurt, Dublin | Paused | **Recommended** |
| **Fly.io Free** | Yes, $5 of usage a month | Yes | Resume in hundreds of ms; cold start about 2 s or more | Paris, Frankfurt, Amsterdam | **Whole month billed** | **Runner-up** |
| Google Cloud Run | Yes, monthly allowance | Yes | Scales to zero | Several, including Paris | Billed | Works, more setup |
| Railway Free | Yes, $5 of usage a month | No | Sleeps after 5–10 min; first request may be a 502 | **Cannot choose** | Stopped | Rejected: region |
| Render Free | Yes | No (optional) | Sleeps after 15 min; **about 1 min** to wake | Frankfurt | Suspended, or billed if a card is on file | Rejected: wake time |
| Oracle Always Free | Yes, a VM | Yes | None (always on) | Home region | Not applicable | Rejected: idle VMs may be reclaimed |
| Koyeb | **Not for new users** | Yes | – | – | – | Rejected |
| Cloudflare Workers / Containers | Workers yes; Containers need a $5 plan | – | – | – | Request fails | Rejected: 10 ms CPU |
| Hetzner VPS | No, from €5.49–5.99 + VAT | Not checked | None | Germany, Finland | Fixed price | Paid baseline |

### Postgres

| Option | Card? | Idle | Expiry | Backups on free | Verdict |
| --- | --- | --- | --- | --- | --- |
| **Neon Free** | No | Sleeps after 5 min, wakes in a few hundred ms | None: "permanent" | 6 h restore window, 1 manual snapshot | **Recommended** |
| Supabase Free | Not confirmed | **Paused after about 7 days of low activity** | Restorable for 1 year | None | Second choice |
| Fly Managed Postgres Developer | Yes ($4, inside the $5) | **15–25 s** to wake | None | 1 daily backup, kept 1 day | Rejected: wake time |
| Aiven Free | No | Powered off if inactive | None | Not confirmed | Rejected: Aiven may change the region at any time |
| Prisma Postgres Free | No | Not checked | None | 12 h point-in-time; no daily backups | Credible; 200k operations a month |
| Render Free Postgres | No | – | **Expires after 30 days, then deleted** | None | Rejected |

## 3. Deciding facts

### Vercel Hobby

- **Allowance:** 4 CPU-hours, 360 GB-hours of memory, 1 million function calls and 100 GB of transfer a month ([Hobby plan](https://vercel.com/docs/plans/hobby), 2026-11-12). This is far more than one user should need.
- **Use rule:** personal or non-commercial only. Vercel may remove a Hobby project "with or without notice" ([terms](https://vercel.com/legal/terms), 2026-10-19). Training data therefore must not live only there; in this setup Vercel stores none.
- **AI training:** on Hobby, Vercel may use "Your Content" to train AI models and share it with third parties, **unless you opt out** in the team settings ([terms](https://vercel.com/legal/terms), section 3). Opt out before entering any data.
- **Request body:** 4.5 MB maximum. The 20 MiB beta needs 4 GB functions, which Hobby does not offer. Responses have the same 4.5 MB cap unless streamed ([function limits](https://vercel.com/docs/functions/limitations), 2026-12-11).
  - Program `.xlsx` (2 MB): fits.
  - Lift Videos: fit, because the phone sends them straight to the bucket.
  - **Hevy import (10 MB in `backend/src/oritank/api/hevy_import.py`): a file above about 4.5 MB fails with a 413.**
- **Duration and memory:** 300 s and 2 GB. Python bundles may be 500 MB ([function limits](https://vercel.com/docs/functions/limitations)).
- **Python:** 3.12 to 3.15, reading `pyproject.toml` and `uv.lock` ([Python runtime](https://vercel.com/docs/functions/runtimes/python), 2026-12-15).
- **Region:** Hobby gets one region. The default is Washington, so it must be changed ([regions](https://vercel.com/docs/functions/configuring-functions/region), 2026-12-16). Frankfurt is `fra1` ([list](https://vercel.com/docs/regions), 2026-12-09).
- **Cold start:** no figure is published for Python. Functions unused for up to 2 weeks are archived, which adds at least 1 s ([runtimes](https://vercel.com/docs/functions/runtimes), 2026-11-18). Pre-warming is for paid plans ([slow functions](https://vercel.com/docs/functions/debug-slow-functions), 2026-12-15).
- **Same origin:** "Services" deploys `frontend/` and `backend/` together. `/api/(.*)` goes to FastAPI with its path unchanged, which matches the app's `/api` prefix ([routing](https://vercel.com/docs/services/routing), 2026-09-23). The `SameSite=Lax; Secure` cookie in `backend/src/oritank/api/auth.py` then works as is. Services is in **beta** on all plans ([services](https://vercel.com/docs/services), 2026-12-16).
- **At the limit:** paused, not billed. A paused team **does not resume by itself** ([fair use](https://vercel.com/docs/limits/fair-use-guidelines), 2026-12-15).

### Fly.io Free

- $5 of usage a month with a card. Without one: $1, once, for 7 days. Up to 3 machines ([Free plan](https://docs.fly.io/about/free-plan)).
- **Going over $5 moves you to the paid plan and bills the whole month from the first cent** ([Free plan](https://docs.fly.io/about/free-plan)). There is then no cap; alerts warn but stop nothing ([cost management](https://docs.fly.io/about/cost-management)).
- A 512 MB machine running all month costs $3.69 at the base rate. Frankfurt is dearer: $7.73 against $6.70 for 1 GB ([pricing](https://docs.fly.io/about/pricing)). One small machine should stay under $5, even always on.
- A suspended machine resumes in a few hundred ms; a cold start takes about 2 s or more ([autostop](https://docs.fly.io/launch/autostop-autostart)).
- Its $4 Postgres fits in the $5, but takes 15–25 s to wake and keeps one backup for 1 day. Fly itself says to keep your own copy ([Developer plan](https://docs.fly.io/postgres/developer-plan)). Neon is the better match.

### Google Cloud Run

- 180,000 vCPU-seconds, 360,000 GiB-seconds and 2 million requests free a month; usage beyond that is billed ([pricing](https://cloud.google.com/run/pricing)).
- Sign-up needs a card or other payment method ([free program](https://docs.cloud.google.com/free/docs/free-cloud-features), 2026-12-15).
- Requests up to 32 MiB, so the Hevy import fits ([quotas](https://docs.cloud.google.com/run/quotas), 2026-12-16).
- The static files must ship in the same container. Putting Firebase Hosting in front strips every cookie except `__session` ([docs](https://firebase.google.com/docs/hosting/manage-cache)), which would break the app's `oritank_session` cookie.
- It needs a container, a registry and billing setup, with no clear gain over Fly here.

### Hosts ruled out

- **Koyeb:** since joining Mistral AI, new users can only sign up for Pro or higher ([announcement](https://www.koyeb.com/blog/koyeb-is-joining-mistral-ai-to-build-the-future-of-ai-infrastructure), 2026-02-17). Pro is $29/month ([pricing](https://www.koyeb.com/pricing)). Its older FAQ still describes a free tier.
- **Render:** waking takes about a minute, and free Postgres expires after 30 days, then is deleted after a 14-day grace period, with no backups ([free docs](https://render.com/docs/free)).
- **Railway:** no card and EU regions exist, but the Free plan cannot choose its region, and its database volume is 0.5 GB ([Free plan](https://docs.railway.com/pricing/free-plan)). A sleeping service's first request may return a 502 ([serverless](https://docs.railway.com/deployments/serverless)). Hobby at $5/month allows a region and always-on services.
- **Oracle:** an instance may be reclaimed when, over 7 days, 95th-percentile CPU, network and (on Arm) memory are all under 20% ([docs](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)). A one-user app would probably look idle. Accounts idle for 30 days may be terminated, and a card is required ([FAQ](https://www.oracle.com/cloud/free/faq/)).
- **Cloudflare:** free Workers get 10 ms of CPU per request ([limits](https://developers.cloudflare.com/workers/platform/limits/), 2026-12-17). Argon2 password checks and Excel parsing should not fit in that. Containers need the $5 Workers Paid plan ([pricing](https://developers.cloudflare.com/containers/platform/pricing/), 2026-12-07).

### Hetzner (paid baseline)

- Cheapest listed: CPX02 at €5.49 ([regular](https://www.hetzner.com/cloud/regular-performance/)) and CX23 at €5.99 ([cost-optimized](https://www.hetzner.com/cloud/cost-optimized/)) a month, excluding VAT. Both pages showed these as unavailable when fetched.
- Backups add 20% ([billing FAQ](https://docs.hetzner.com/cloud/billing/faq/)): daily, 7 kept ([backups](https://docs.hetzner.com/cloud/servers/backups-snapshots/overview/), 2026-09-03). An IPv4 address is billed separately.
- Always on and no app limits, but you run the OS, Postgres, HTTPS and updates. At this price it is more work than Neon Launch, and not clearly safer.

### Neon Free (database)

- "Permanent (not a trial); no credit card required" ([pricing](https://neon.com/pricing), 2026-12-14).
- Per project: 1 GB of storage, 100 CU-hours a month (400 hours at the smallest size) and 5 GB of transfer ([plans](https://neon.com/docs/introduction/plans), 2026-12-16).
- Sleeps after 5 min and wakes within a few hundred ms ([scale to zero](https://neon.com/docs/introduction/scale-to-zero), 2026-11-04).
- Frankfurt is `aws-eu-central-1` ([regions](https://neon.com/docs/introduction/regions), 2026-11-21).
- **At a limit:** out of compute or transfer, the database stops until the next period and even `pg_dump` fails. Out of storage, writes fail but reads work. "None of these limits delete your data" ([plans](https://neon.com/docs/introduction/plans)).
- **The weak point is backups:** a 6-hour history, 1 manual snapshot and no schedule ([backups](https://neon.com/docs/postgres/backup-restore/backups)). A mistake noticed the next day cannot be undone from Neon's history.

### Supabase Free

- 500 MB of database storage ([pricing](https://supabase.com/pricing)).
- Pauses projects with low activity over 7 days, with an email warning first. They can be restored for 1 year ([pausing](https://supabase.com/docs/guides/platform/free-project-pausing), 2026-09-22). A holiday could trigger this.
- Free projects are told to export their own data ([backups](https://supabase.com/docs/guides/platform/backups), 2026-11-12). Pro is $25/month.

### Videos: Cloudflare R2

- 10 GB of storage, 1 million writes and 10 million reads free a month, with free downloads ([pricing](https://developers.cloudflare.com/r2/pricing/), 2026-12-15). At the 500 MB maximum, that is only about **20 videos**.
- For a subscription started from 2027-01-01, extra storage costs $0.0185 per GB-month (same page). 50 GB would cost about $0.74.
- **Card: plan on needing one.** You must "complete the checkout flow" to enable R2 ([get started](https://developers.cloudflare.com/r2/get-started/), 2026-11-12), and Cloudflare requires a payment method for purchases ([billing docs](https://developers.cloudflare.com/billing/llms-full.txt)). No page says outright that the free tier needs a card.
- R2 use beyond the free tier is billed. Budget alerts exist, but hard spending limits cover only Workers and Durable Objects ([usage billing](https://developers.cloudflare.com/billing/understand/usage-based-billing/), 2026-12-14).
- **Card-free alternative:** Neon Object Storage gives 5 GB per project, in Frankfurt, with presigned URLs and CORS ([overview](https://neon.com/docs/storage/overview), 2026-12-08; [S3 support](https://neon.com/docs/storage/s3-compatibility)). Use a **separate Neon project**: storage and Postgres share the 5 GB of transfer, and using it up suspends that project's database.

## 4. Recommended setup

| Piece | Service | Cost |
| --- | --- | --- |
| PWA + API, one domain | Vercel Hobby, `fra1`, free `*.vercel.app` address | €0 |
| Postgres | Neon Free, Frankfurt | €0 |
| Lift Videos | R2, private bucket, EU | €0 up to 10 GB |
| Daily backup | `pg_dump` from GitHub Actions to a second private R2 bucket | €0 |

### What the user must do personally

1. Create a Vercel account on Hobby and **turn off AI model training** in the team settings.
2. Create a Neon account (no card) and a project in Frankfurt.
3. Create a Cloudflare account and enable R2 (expect to enter a card). Set a budget alert.
4. Choose the app password when the account is created.

### Repo changes

1. **`vercel.json` at the root:** two services, `frontend/` and `backend/`, with rewrites for `/api/(.*)` and then `/(.*)`, and the region set to `fra1`. Add an `index.html` fallback for the frontend, because deep links do not work by default for Vite apps ([Vite](https://vercel.com/docs/frameworks/frontend/vite)).
2. **Backend entrypoint:** point Vercel at `oritank.main:app`. The `src/` layout needs a test deployment.
3. **Hevy import:** no change is strictly needed. For a file over 4.5 MB, run the backend on the PC against the Neon database and import there once. A better later fix is for the phone to send the workouts in batches. At minimum, lower the limit and show a clear message.
4. **Backup job:** a scheduled workflow (see below).

The existing `pool_pre_ping=True` in `backend/src/oritank/db.py` already replaces connections dropped while Neon slept.

### Steps

1. From the PC, with `ORITANK_DATABASE_URL` set to Neon's **direct** connection string (Neon recommends direct connections for migrations and `pg_dump`: [pooling](https://neon.com/docs/connect/connection-pooling)), using the `postgresql+psycopg://` prefix:
   `uv run alembic upgrade head`, `uv run oritank seed-catalog`, `uv run oritank create-account --email …`
2. Create the R2 bucket, an access key limited to it, and a CORS rule allowing `PUT` and `GET` from the app's address.
3. In Vercel, set the database URL, `ORITANK_VIDEO_STORAGE=s3` and the `ORITANK_S3_*` values for **Production only**, so preview builds cannot touch real data.
4. Import the repo, deploy, then check sign-in, a deep link, offline logging and sync, a program import and a video upload.
5. Turn on the backup and **do one test restore before relying on the app**.

Later migrations run from the PC the same way, after a fresh dump.

### Backup plan

- **Daily `pg_dump` to a private R2 bucket**, with an access key separate from the app's. Keep 30 daily and 12 monthly copies. Neon documents this pattern with GitHub Actions and S3 ([guide](https://neon.com/docs/manage/backups-aws-s3-backup-part-2)).
- **Put the workflow in a small private repo.** In a public repo, GitHub disables schedules after 60 days without activity ([docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)). Never save a dump as a workflow artifact or commit it in the public repo.
- **Monthly:** copy one dump to the PC.
- **Before each migration:** replace Neon's single manual snapshot.
- **Alert on failure.** A backup that stops silently is the main risk of the free setup.
- Videos have only one copy, in R2. Keep important originals on the phone or PC.

**After any restore or database move, sign out and back in on every device.** The sync cursor (`backend/src/oritank/changes.py`) uses Postgres transaction ids, which start again in a new database. A phone holding an old, higher cursor could silently miss changes. Signing out clears the cursor (`frontend/src/auth/useMe.ts`) and forces a full pull, but also clears the phone's local copy. Check that nothing unsynced or missing from the restored database exists only on that phone. This is my reading of the code, not a tested result.

### The paid step worth taking

Neon Launch costs $0.106 per CU-hour and $0.35 per GB-month, with no minimum ([pricing](https://neon.com/pricing)). At about 2 hours a day on the smallest size: 15 CU-hours ≈ $1.60, plus storage, history and snapshots, so **about $2/month**. Usage is metered, so this is an estimate and not a cap. It needs a payment method. Set the history window to 7 days and schedule daily snapshots; keep the R2 dump as the copy outside Neon.

## 5. Risks and things not confirmed

**Risks**

- Vercel can end a Hobby project without notice. Data is unaffected, and the app can move to Fly with a Dockerfile.
- Vercel Services is in beta. If it fails, build the frontend into the FastAPI project: Vercel supports FastAPI's `app.frontend()` and serves those files from its CDN ([FastAPI on Vercel](https://vercel.com/docs/frameworks/backend/fastapi), 2026-12-16).
- The first online request after a break wakes both Vercel and Neon. Logging is offline-first, so this should delay sync, not logging.
- R2 can bill small amounts past 10 GB; watch the video total.
- Three free services mean three sets of terms that can change.

**Not confirmed**

- Vercel's real cold start for this Python app. Measure it on the first deployment.
- Whether Vercel Hobby ever asks for a card. The docs mention one only for Pro.
- An explicit official statement that R2's free tier requires a card.
- That Vercel Services builds this repo's `src/` layout and `uv.lock` without adjustment.
- That large sync pages (up to 5,000 rows on request; 1,000 by default) always stay under Vercel's 4.5 MB response cap.
- A request size limit on Fly.io. None was found in the pages read.
- That this app's presigned uploads, which sign `Content-Length`, work on Neon Object Storage.
- Backups on Aiven's free plan, and Hetzner's current stock and IPv4 price.
