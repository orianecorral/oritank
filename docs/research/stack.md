# Research: which stack should oritank v1 use?

Ticket: [#6](https://github.com/orianecorral/oritank/issues/6) (map: #1). Researched 2026-12-10.
Every version and price below was read from the owning source on that date. Lines marked **(estimate)** or **(unverified)** are my own reasoning, not a sourced fact.

## Constraints (from #1 and #6)

- Python backend.
- Mobile-first PWA used mid-session in the gym: fast set logging, an EMOM timer, offline logging if possible, and sync between phone and desktop through a cloud backend.
- Lift Video upload, then a **Verdict** computed server-side by pose estimation after upload, never live. This is a CPU or GPU job.
- LLM-assisted Program Generation.
- One athlete in v1. Nothing may rule out more athletes later.
- Low cost.
- The frontend is open, but it must win the athlete's approval through prototypes.

## 1. Python web framework

| Option | Current version (PyPI) | Notes |
|---|---|---|
| **FastAPI** | 0.166.0 (2026-12-09), Python ≥3.11 | Built for JSON APIs, on Pydantic 2.14.4 and Uvicorn 0.56.0. Pydantic models can double as the JSON schema for LLM structured output in Program Generation. It ships no auth, admin or ORM, so you add SQLAlchemy 2.1.10 + Alembic 1.20.1 (or SQLModel 0.0.50). |
| **Django** | 6.1.4 (2026-12-02), Python ≥3.12 | Ships auth, users, groups and an admin, which helps the later multi-athlete work. Django 6.0 added a built-in Tasks framework, but its "two built-in backends … are primarily intended for development and testing", and Django "does not provide a worker mechanism" ([6.0 release notes](https://docs.djangoproject.com/en/6.0/releases/6.0/)). Use django-ninja 1.8.0 for a typed JSON API. |
| Litestar | 2.25.0 (2026-10-18) | Close to FastAPI with more built in. The community is smaller. |

Versions are from `https://pypi.org/pypi/<pkg>/json`.

**Trade-off.** The frontend is a PWA that talks to an API (section 8), so the backend is mostly an API, a job enqueuer and an LLM caller. FastAPI fits that shape with the least ceremony. Django earns its weight only if you want the admin and the user model for free. Its built-in auth matters later, not in v1.

## 2. Database

**Use PostgreSQL.** The relational model fits the domain: Program → Session → Exercise Schema, and Workout → sets. JSONB covers the semi-structured parts (pose keypoints, LLM drafts). Postgres can also be the job queue (section 4), so no Redis is needed.

Hosted options:

- **Fly.io Managed Postgres, Developer plan:** $4/month, storage included ([docs.fly.io/about/pricing](https://docs.fly.io/about/pricing)).
- **Neon Free:** 1 GB per project, 100 CU-hours per project per month, and scale to zero after 5 minutes idle (can't be turned off on Free). The paid Launch plan has no minimum: $0.106/CU-hour and $0.35/GB-month ([neon.com/pricing](https://neon.com/pricing)).
- **Supabase Free:** 500 MB database, 1 GB file storage, 50,000 auth MAU, and "Free projects are paused after 1 week of inactivity". Pro is $25/month ([supabase.com/pricing](https://supabase.com/pricing)). A week-long training break would pause a free project, which is a real risk for a gym app.
- **Self-hosted** on the same VPS as the app (section 6). Cheapest, but you own the backups.

**Multi-athlete seam.** Every owned row (Program, Workout, Lift Video, Verdict) gets an `athlete_id` foreign key from day one, even though v1 has one athlete. This is the cheapest seam that keeps multi-user open. Postgres row-level security can be added later without changing the schema **(unverified as a later need)**.

## 3. Lift Video object storage

| Option | Storage | Egress | Free tier |
|---|---|---|---|
| **Cloudflare R2** (Standard) | $0.0185/GB-month. Existing pay-as-you-go accounts keep $0.015 until 2027-03-15. | Free | 10 GB-month, 1M Class A ops, 10M Class B ops per month |
| Backblaze B2 | $6.95/TB-month (about $0.007/GB) | Free up to 3× stored data, then $0.01/GB | First 10 GB |

Sources: [R2 pricing](https://developers.cloudflare.com/r2/pricing/), [B2 pricing](https://www.backblaze.com/cloud-storage/pricing).

**Upload path.** The browser PUTs the file straight to the bucket using a presigned URL that the backend mints. The video never passes through the API server.

- R2 presigned URLs support `GET`, `HEAD`, `PUT` and `DELETE`, but not `POST`.
- Expiry can be up to 7 days.
- Browser use needs a CORS rule on the bucket.

Source: [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/).

**Volume (estimate).** A judged attempt clip is about 15–30 s. At phone 1080p that is tens of MB per clip, so roughly 10 clips a week is about 1–3 GB a month. The R2 free tier covers months of that, and after it the cost is cents. Downscaling or transcoding after analysis cuts it further.

The privacy of Lift Videos is still open on the map ("Storage and privacy for Lift Videos"). Both options support private buckets with presigned GETs.

## 4. Background job runner (video analysis)

The [FastAPI docs](https://fastapi.tiangolo.com/tutorial/background-tasks/) say `BackgroundTasks` suits small jobs. For "heavy background computation" they point to tools like Celery, which "require … a message/job queue manager, like RabbitMQ or Redis". Pose estimation on a video is heavy, so it needs a real queue and a separate worker process.

| Runner | Version (PyPI) | Broker | Fit |
|---|---|---|---|
| **Procrastinate** | 3.12.0 (2026-11-19) | **PostgreSQL 13+ only** | Sync and async, Django integration, retries, periodic tasks, locks ([docs](https://procrastinate.readthedocs.io/en/stable/)). No extra infrastructure. |
| Celery | 5.7.0 | Redis or RabbitMQ | The most mature option, with the most moving parts. |
| RQ | 3.1.0 | Redis | Simple, but needs Redis. |
| Dramatiq | 2.2.1 | Redis or RabbitMQ | Good defaults, but needs a broker. |
| arq | 0.28.0 (last release 2026-04) | Redis | Async-native. Releases are slow. |

**Pose model.** MediaPipe Pose Landmarker (`mediapipe` 1.3.0, 2026-12-03) has a Python `VIDEO` running mode (`detect_for_video`) that "processes every frame in order … (no frame drops)". It outputs 33 3D landmarks and comes in lite, full and heavy variants ([docs](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker/python)). The Python page documents no GPU delegate. The alternative is Ultralytics YOLO pose (`ultralytics` 8.4.231), which uses GPU through PyTorch.

**CPU vs GPU (estimate, to measure).** Post-upload Verdicts don't need to be fast. A single 30 s clip (about 900 frames) on a CPU worker should finish in about a minute or less with MediaPipe lite or full. So start on CPU. If a heavier model is needed, run the job on serverless GPU (section 6) instead of renting a GPU box.

## 5. Auth path (single athlete now, multi-user later)

- **FastAPI Users** (15.0.5) README: "**This project is now in maintenance mode.**" It says "no new features will be added", and a successor is in progress ([repo](https://github.com/fastapi-users/fastapi-users)). Don't adopt it for a new project.
- **v1:** one account. Use a password or emailed magic link, plus an HttpOnly session cookie (same-site, served from the API's domain). Either is a small amount of code on FastAPI, or free with Django's `contrib.auth`. `Authlib` 1.9.11 covers OAuth/OIDC if "Sign in with Google/Apple" is wanted later.
- **Later multi-user:** two paths.
  - (a) Keep your own user table. This is Django auth or your own FastAPI tables, with the `athlete_id` seam from section 2 and a coach↔athlete relation.
  - (b) Hand identity to a managed provider and verify its JWTs in Python. Supabase Auth includes 50,000 MAU free.

  Both work if v1 already keys every row by `athlete_id`.

## 6. Hosting options and rough monthly cost

Prices are as listed on the provider pages on 2026-12-10. Totals are **estimates** for one athlete.

**A. One VPS (Hetzner Cloud).** Docker Compose runs Caddy, the API, the worker and Postgres.

- CPX12: 1 vCPU, 2 GB, 40 GB NVMe, €9.99 (HEL1) / €11.99 (NBG1) per month.
- CPX22: 2 vCPU, 4 GB, 80 GB, €16.99–19.99.
- 20 TB traffic in the EU. Prices exclude VAT ([Hetzner regular performance](https://www.hetzner.com/cloud/regular-performance/)).
- **≈ €10–20/month + R2 ≈ €0.** The cheapest option, and a CPU pose job fits on CPX22. You own OS updates, backups and TLS (Caddy handles TLS).

**B. Fly.io (managed machines).**

- API on shared-cpu-1x 512 MB: $3.69.
- Worker on shared-cpu-1x 1 GB: $6.70. Or shared-cpu-2x 2 GB: $13.39, which can be stopped when idle.
- Managed Postgres Developer: $4.
- Volumes: $0.15/GB.

Source: [docs.fly.io/about/pricing](https://docs.fly.io/about/pricing). **≈ $15–25/month + R2.** Less ops work, and it scales out per process. The pricing page doesn't mention GPUs.

**C. Railway.** Hobby is $5/month including $5 of usage. Usage rates are about $20 per vCPU-month, $10 per GB-RAM-month, $0.15 per GB volume and $0.05/GB egress ([railway.com/pricing](https://railway.com/pricing)). The easiest deploy. An always-on API, worker and Postgres likely totals **≈ $10–25/month (estimate)**.

**GPU burst (any of the above): Modal.**

- The Starter plan includes $30/month of free credits.
- T4 costs $0.000150/s, about 55 GPU-hours inside the credit.
- L4 costs $0.000206/s.
- CPU costs $0.0000131 per core per second.

Source: [modal.com/pricing](https://modal.com/pricing). The worker can call a Modal function only for GPU pose jobs, so GPU cost is about $0 at one athlete's volume.

**LLM (Program Generation).** Choosing the model is a separate open question on the map, and I didn't price it here. Program drafts are a few calls a month, so the cost is noise next to hosting.

## 7. PWA capabilities on iOS and Android

Support data is from [mdn/browser-compat-data](https://github.com/mdn/browser-compat-data) (main branch, 2026-12-10) unless noted.

| Need | Android (Chrome) | iOS (Safari / Home Screen app) | Implication |
|---|---|---|---|
| **Screen Wake Lock** (EMOM timer) | Chrome 84+ | Safari 16.4–18.3: partial, "Does not work in standalone Home Screen Web Apps". **Fixed in iOS 18.4**: "The Screen Wake Lock API now also works in Home Screen Web Apps on iOS and iPadOS 18.4" ([WebKit 18.4](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/)). | Works on current devices. The lock is released when the page is hidden, so re-acquire it on `visibilitychange` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)). |
| Timer accuracy | — | — | Compute the EMOM from `Date.now()` deltas, not by counting `setInterval` ticks, because background tabs throttle timers **(standard practice, not sourced here)**. |
| **Camera upload** | `<input type="file" accept="video/*" capture="environment">` opens the camera or a file picker ([MDN capture](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/capture)) | Same | No native code is needed to record or pick a Lift Video. MDN marks `capture` as "Limited availability" because desktop browsers ignore it. That's fine for a phone-first app. |
| **Offline data** (IndexedDB + service worker) | Yes | Yes | Log sets into IndexedDB (for example Dexie 4.4.7) and sync when back online. |
| Background Sync (`SyncManager`) | Chrome 49+ | **Not supported** (Safari `false`) | You can't rely on it. Sync on app open, `online` event and `visibilitychange` instead. |
| Background Fetch | Chrome 74+ | **Not supported** | Large video uploads must happen while the app is open. Show progress and resume. |
| `StorageManager.persist()` | Chrome 55+ | Safari 15.2+ | Request persistence. WebKit grants it "based on heuristics like whether the website is opened as a Home Screen Web App" ([WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)). |
| 7-day storage cap (Safari ITP) | n/a | Home Screen apps "have their own counter of days of use", and WebKit doesn't expect a first-party web app's data to be deleted ([WebKit ITP](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/)) | Install the app to the Home Screen on iPhone. Treat the server as the source of truth anyway. |
| Web Push | Chrome 42+ | iOS 16.4+, Home Screen apps only. Declarative Web Push from 18.4. | Optional, for example "your Verdict is ready". |

## 8. Frontend candidates for the prototypes

The prototypes to test are the logging screen and the Exercise Schema view (#6). Offline logging and the EMOM timer need meaningful client-side state, so the shortlist leans to SPA/PWA frameworks.

### A. SvelteKit (Svelte 5.60.2, @sveltejs/kit 3.5.2) + `@vite-pwa/sveltekit` 2.0.6

- **Pros:**
  - Small bundles and fast first load on a gym phone.
  - Reactive state stays terse, which suits a dense set-logging screen.
  - Service workers are first-class: "if you have a `src/service-worker/index.ts` file it will be bundled and automatically registered" ([SvelteKit docs](https://svelte.dev/docs/kit/service-workers)).
  - A static adapter makes it a pure client that talks to the Python API.
- **Cons:**
  - A smaller component and library ecosystem than React.
  - Fewer ready-made UI kits.

### B. React 19.3.1 + Vite 8.4.2 + TanStack Query 5.108.7 + Dexie + `vite-plugin-pwa` 2.0.0

- **Pros:**
  - The largest ecosystem: charts for Progress views, drag-and-drop for Supersets, UI kits.
  - The most examples and the best coding-agent familiarity.
  - TanStack Query plus Dexie is a well-trodden offline-cache pattern.
- **Cons:**
  - More boilerplate and a heavier bundle.
  - More decisions to make: router, state, UI kit.

### C. HTMX 2.0.11 + Alpine.js 3.17.6, rendered by the Python backend (Jinja / Django templates)

- **Pros:**
  - One language and one deploy.
  - The least JavaScript.
  - Very fast to build server-driven screens such as Program and Exercise Schema views, Verdict pages and settings.
- **Cons:** HTMX's own essay says "if your application requires full functionality in an offline environment, then the hypermedia approach is not going to be an acceptable one". It also says hypermedia struggles with "many UI dependencies … Particularly difficult … when these dependencies are dynamic" ([htmx.org](https://htmx.org/essays/when-to-use-hypermedia/)). The logging screen and the EMOM timer are exactly that kind of screen.
- **Verdict:** prototype it only if offline logging is dropped from v1.

**Suggested prototype plan.** Build the *same* logging screen in A and B, with a superset, the EMOM timer with wake lock, and offline add-set. Let the athlete use both in a real session on their phone. Prototype C only if offline logging is dropped from v1.

## Recommendation

- **Backend:** FastAPI + SQLAlchemy 2.1 + Alembic + Pydantic 2. Pydantic schemas are shared with the LLM structured output. Pick Django 6 + django-ninja instead only if a built-in admin and user model are wanted now.
- **Database:** PostgreSQL, with `athlete_id` on every owned row from day one.
- **Jobs:** Procrastinate on the same Postgres, with a separate worker process that runs MediaPipe Pose Landmarker on CPU. Burst to Modal GPU only if a heavier model is needed.
- **Video:** Cloudflare R2 private bucket, direct browser upload with presigned PUT, analysis triggered by a job.
- **Auth:** a single account with a session cookie in v1, keyed by `athlete_id`. Avoid FastAPI Users (maintenance mode). Decide own-users vs managed provider when multi-athlete work starts.
- **Hosting:** one Hetzner CPX22 (≈ €17–20/month) running Compose (Caddy, API, worker, Postgres with nightly `pg_dump` to R2) is the lowest cost. Fly.io (≈ $15–25/month) is the low-ops alternative. Either way, total spend should stay under about €25/month for one athlete.
- **Frontend:** prototype SvelteKit vs React+Vite as installable PWAs. Use IndexedDB for offline logging, server-wins-on-conflict sync triggered on open and online (no Background Sync on iOS), timestamp-based EMOM with Screen Wake Lock (iOS ≥ 18.4), and `capture="environment"` for Lift Video recording.

### Open items this research didn't settle

- Real pose-job runtime on CPU for a Final Rep / FNSL clip. Measure it with the athlete's reference videos.
- The LLM choice and its cost (a separate map item).
- Sync conflict rules for offline logging (a separate map item).
- Whether the athlete is on iOS ≥ 18.4. Wake lock in a Home Screen app depends on it.
