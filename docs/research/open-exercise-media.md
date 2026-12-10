# Openly licensed exercise media for oritank

Research for [#14](https://github.com/orianecorral/oritank/issues/14), checked on 2026-12-10.

**Question.** The exercises-dataset data is MIT, but its Gym visual GIFs need a paid N-CRFL licence ([#13](https://github.com/orianecorral/oritank/issues/13)). Which media sources have a licence that clearly allows an Exercise Schema in a personal web/Android app, and later in a free multi-athlete app?

**Short answer.** No open source covers all of the athlete's lifts. **wger** is the best ready-made source: per-item CC licences readable from its API, 1080p videos for pull-ups, dips and squats, and French text. **Everkinetic** line drawings (CC BY-SA 4.0) fill in chin-ups, dips and squats. Muscle-up, front lever and pause squat have no usable open animation. For those, the only fully clean route is a **custom 3D figure** built from CC0 parts. **free-exercise-db / wrkout images are out**: their own maintainers say the images were scraped.

No media was downloaded into the repo.

## Summary table

"Licence verified" means I read the licence on the owner's primary source: the repo LICENSE, the API's licence field, or the official terms page.

| Source | Licence (media) | Licence verified? | Format / style | Resolution | Athlete's lifts covered | French | Integration |
|---|---|---|---|---|---|---|---|
| **wger** (wger.de API) | Per item: CC BY-SA 3.0, CC BY-SA 4.0, CC0 | **Verified** (API `license` field per image and video) | Photos, drawings, 3D renders; MP4 videos | Images up to the original size, with 200/400 px thumbnails; videos 1920×1080 | Pull-up (image + video), chin-up (image), dips (image + 3 videos), squat (4 videos), front squat, box squat, ring dip, push-ups, rows. **No media** for muscle-up, front lever, paused squat | **Yes**: 584 of 982 exercises have a French name, 570 a French description | REST API, JSON, CORS-friendly; attribution data per item |
| **Everkinetic** ([everkinetic/data](https://github.com/everkinetic/data)) | CC BY-SA 4.0 | **Verified** (repo LICENSE.md). The original site only says "Creative Commons" in its title | 2-frame line drawings (start/end), PNG + SVG | PNG 615×694; SVG scales | Pull-ups, chin-ups (several grips), chest/triceps dips, bench dips, barbell squat, front squat, box squat. No muscle-up, front lever, pause squat | No (English) | Static files in a GitHub repo, `exercises.json` with steps and muscles |
| **Custom 3D: MakeHuman / Quaternius / Kenney figure + CMU mocap or hand-keyed animation** | MakeHuman output: no claim (assets CC0). Quaternius and Kenney: CC0. CMU mocap: "may be copied, modified, or redistributed without permission" | **Verified** (MakeHuman LICENSE.md, Quaternius pack page, Kenney asset page, CMU FAQ) | Real-time three.js (glTF) or rendered loops (WebM/GIF), in any style | Any | **All** lifts, if animated by hand. CMU only has generic squats and one "pull up, dangle…" clip | Our own text | High effort: modelling + animating each Exercise |
| **Mixamo** (Adobe) | Royalty-free for "personal, commercial, and non-profit projects" | **Partly verified**: royalty-free grant read on the official FAQ (archived 2026-07-06). The "no raw file redistribution" rule and the catalogue contents are **not verified** (community posts only; the catalogue needs an Adobe login) | Rigged 3D characters + FBX animations, so it can render to loops | Any | Unverified. A generic library; unlikely to have weighted dip, muscle-up, front lever or pause squat | No | Needs an Adobe ID; render to WebM/GIF, or ship GLB (redistribution risk) |
| **Wikimedia Commons** | Per file: public domain, CC BY, CC BY-SA | **Verified per file** (Commons API) | Mixed GIFs, photos | Animated GIFs are tiny (151×151 to 442×646) | Muscle-up GIF (PD, 151×151), weighted pull-up GIF (PD, 151×167), squat GIF (CC BY-SA 4.0), front lever photos | Mixed | File by file; inconsistent style |
| **free-exercise-db** (yuhonas) | Repo is Unlicense, but the **images were scraped** | **Verified as not usable**: the owner says he has "no idea where the images are from" | 2 photos per exercise (start/end) | 850×567 JPEG | Covers almost everything, including Weighted_Pull_Ups, Muscle_Up, Parallel_Bar_Dip, Chin-Up | No | Easy, but legally unsafe |
| **wrkout/exercises.json** | Repo is Unlicense; images scraped | **Verified as not usable**: CONTRIBUTING says the images were "scrapped off the internet" | Same images as free-exercise-db | Same | Same | No | Same |

## Candidates in detail

### 1. wger: best ready-made source

- **Licence.** Each image, video and exercise translation carries a `license` id and `license_author`. The `/api/v2/license/` endpoint lists five licences: CC BY-SA 3, CC BY 4, CC BY-SA 4, CC0, ODbL ([API](https://wger.de/api/v2/license/)). Snapshot on 2026-12-10:
  - 402 images: 308 CC BY-SA 4.0, 88 CC BY-SA 3.0 (mostly Everkinetic drawings), 6 CC0 ([`/exerciseimage/`](https://wger.de/api/v2/exerciseimage/?limit=500)).
  - 178 videos, all CC BY-SA 4.0, 172 of them 1920×1080 H.264 ([`/video/`](https://wger.de/api/v2/video/?limit=500)).
  - Exercise text: CC BY-SA 4.0 per translation ([`/exerciseinfo/`](https://wger.de/api/v2/exerciseinfo/)).
- **Conditions.** Attribution (author + licence + link) for every item. **ShareAlike** applies only if we *adapt* the media, for example by cropping it into a new animation; displaying it unchanged with credit does not make oritank share-alike. The wger server code is AGPL-3.0 ([repo](https://github.com/wger-project/wger)), which doesn't matter as long as we only consume the API.
- **Caveats found in the data:**
  - **6 images credit `yuhonas/free-exercise-db`** as author (exercises 204, 308, 1824). They inherit that dataset's scraped-image problem, so **exclude them**.
  - 46 images are flagged `is_ai_generated: true`. Licence-wise they're usable, but check them for quality.
  - The `style` field separates line art, 3D, photos, etc. Styles are mixed, so there is no single visual identity.
- **Coverage** (exercise id → media):
  - Pull-ups 475 (1 image, 1 video); Chin Up 152 (2 Everkinetic drawings); Dips 194 (1 image, 3 videos); Squats 615 (4 videos); Front Squats 257; Box squat 977; Barbell Full Squat 1801.
  - TRX/Rings Dip 2767; push-up variants; many rows.
  - **Muscle up 423, Front Lever 1245, Front lever tuck 1214 and Paused Squats 2662 exist as entries but have no media.**
  - No "weighted" pull-up or dip variant has its own media, so the parent's media would be used (matching the Variation rule from #8).
- **French.** Language id 12. 584 exercises have a French name and 570 a French description (e.g. Pull-ups → "Tractions", Chin Up → "Traction en supination").

### 2. Everkinetic: clean, consistent line drawings

- **Licence.** [everkinetic/data LICENSE.md](https://github.com/everkinetic/data/blob/main/LICENSE.md) is CC BY-SA 4.0. The README credits "http://everkinetic.com created by Greg Priday". The archived 2016 `db.everkinetic.com` page is titled "Everkinetic | Creative Commons Exercise Images" (Wayback 20160313055720), but I found no licence sentence on the original site. wger also redistributes these drawings under CC BY-SA 3.0, credited "Everkinetic". The CC licensing is therefore consistent across sources, though the exact *version* differs (3.0 on wger, 4.0 in the repo).
- **Format.** 293 exercises, each a "relaxation" and a "tension" frame, as PNG (615×694) and SVG ([dist/](https://github.com/everkinetic/data/tree/main/dist)). Two SVG frames can be cross-faded into a simple loop. Making that loop is an adaptation, so ShareAlike would apply to the loop itself (publish it under CC BY-SA too).
- **Coverage.** Pull Ups, Chin Ups, Narrow Parallel Grip Chin-ups, Wide Grip Chin Up, Chest Dips, Tricep Dips using Body Weight, Bench Dips, Barbell Squat, Front Squat with Barbell, Box/bench squats, Zercher, Overhead Squat. No muscle-up, front lever or pause squat.
- **French.** None.

### 3. Custom 3D figure from CC0 parts: the only route that covers every lift

- **Figure:**
  - **MakeHuman.** Assets are CC0 1.0, and "the MakeHuman project makes no claim whatsoever over output such as exports to files (FBX, OBJ, DAE, MHX2...) … renderings" ([LICENSE.md](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md)).
  - **Quaternius Universal Animation Library.** "Free to use in personal, educational and commercial projects. (CC0 License)". Ships FBX/GLB/Blend; locomotion, push, crawl… but no exercise clips ([pack page](https://quaternius.com/packs/universalanimationlibrary.html)).
  - **Kenney Animated Characters.** CC0 ([page](https://kenney.nl/assets/animated-characters-1)).
- **Motion:**
  - **CMU Graphics Lab Motion Capture Database.** "This dataset of motions is free for all uses" ([home](http://mocap.cs.cmu.edu/)), and "may be copied, modified, or redistributed without permission" ([FAQ](http://mocap.cs.cmu.edu/faqs.php)). A keyword search finds several "squats" clips and one "pull up, dangle, sit, lower self to ground" clip. There are no dips, muscle-ups or levers. CMU asks for an acknowledgement.
  - Everything else would be **hand-keyed** in Blender, which is what the archived [prototype/exercise-schemas](https://github.com/orianecorral/oritank/tree/prototype/exercise-schemas) mannequin already did for chin-up, dip and squat.
- **Licence position:** the cleanest of any option. Everything is CC0 or "free for all uses", there is no ShareAlike, and oritank owns the result.
- **Cost:** animating each Exercise. #8 rejected this look in favour of the Gym visual GIFs, so this route reopens that decision.

### 4. Mixamo: usable for renders, but the terms are thin

- **Verified** (official FAQ, Wayback snapshot 2026-07-06 of [helpx.adobe.com/…/mixamo-faq.html](https://helpx.adobe.com/creative-cloud/faq/mixamo-faq.html); the live page returns 403 to automated reads):
  - "Mixamo is available free for anyone with an Adobe ID and does not require a subscription to Creative Cloud."
  - "You can use both characters and animations royalty free for personal, commercial, and non-profit projects including: illustrations and graphic art, 3D print, films, video games."
  - Apps and websites aren't named, but the list is introduced with "including", so it is not exhaustive.
- **Not verified** (community FAQ by a non-staff user, 2022, [Adobe community](https://community.adobe.com/questions-696/mixamo-faq-licensing-royalties-ownership-eula-and-tos-589400)):
  - "the only thing you can't do is distribute the raw character and animation files".
  - No attribution required.
  - No use for ML training.
- **Practical reading:** shipping **rendered** loops (WebM/GIF) in the app looks fine. Serving the FBX/GLB to the browser for a live three.js figure gets close to distributing raw files, so it is risky. Committing raw Mixamo files to the public repo is clearly out.
- **Catalogue:** not verified, since browsing needs an Adobe login. Third-party "Mixamo-compatible" fitness packs on Fab are paid and have their own licences. Expect generic moves (squats, push-ups) rather than weighted dips, muscle-ups or front levers.

### 5. Wikimedia Commons: patchy gap-filler

Checked through the Commons API (`imageinfo` → `extmetadata.LicenseShortName`):
- `File:Muscle-up.gif`: public domain, 151×151, by Extremistpullup.
- `File:Weighted, wide-grip pullup video.gif`: public domain, 151×167, same author.
- `File:Agachamento.gif` (squat): CC BY-SA 4.0, 442×646.
- `File:Hook grip GIF.gif`: CC BY-SA 4.0, 202×202.
- Front lever exists only as photos (e.g. `File:Front lever - Serhii Solodkyi 18280.jpg`, CC BY-SA 4.0).

The styles are inconsistent and the files tiny. Use Commons for one-off gaps only, and check each file's licence.

### Rejected: free-exercise-db and wrkout/exercises.json images

- [yuhonas/free-exercise-db](https://github.com/yuhonas/free-exercise-db) (Unlicense, 880 exercises) is a rework of [wrkout/exercises.json](https://github.com/wrkout/exercises.json) (Unlicense).
- The images come from the original repo, whose [CONTRIBUTING.md](https://github.com/wrkout/exercises.json/blob/master/CONTRIBUTING.md) says: "these have been scrapped off the internet, therefore l do not own the copy right for these images and would advise against using them in comercial projects."
- The free-exercise-db owner: "I actually have no idea where the images are from or if they are royalty free so usage would be at your own risk" ([issue #2](https://github.com/yuhonas/free-exercise-db/issues/2)).
- A reverse image search in [wrkout#305](https://github.com/wrkout/exercises.json/issues/305) traces them to bodybuilding.com, whose terms forbid reuse.
- The Unlicense cannot cover images the maintainers do not own. **Do not use these images**, not even for a personal app in a public repo. The text data is a separate question and is not needed, since exercises-dataset (MIT) already seeds the catalog.

## Other sources noted, not pursued

- **wrkout.xyz** and **ExerciseDB / Gym visual**: commercial, paid licences.
- **Darebee**: CC BY-NC-ND per a search snippet; not verified, and NoDerivatives blocks any reformatting.

## Ranked recommendation

1. **wger as the default Exercise Schema source.** Licence verified per item. Use only items whose licence is CC0, CC BY or CC BY-SA. Show `license_author` + licence on the Exercise Sheet. Exclude the 6 `yuhonas/free-exercise-db` images. It covers pull-up, chin-up, dip and squat (1080p videos for pull-up, dip and squat), and it adds French names and descriptions.
2. **Everkinetic drawings to fill gaps and for a consistent "line art" style.** Licence verified (CC BY-SA 4.0). Covers chin-up grips, dips and squats. A two-frame SVG loop is an adaptation, so publish it CC BY-SA.
3. **Custom CC0 3D figure (MakeHuman/Quaternius + hand-keyed or CMU motion) for muscle-up, front lever, pause squat and weighted variants.** Licence verified and cleanest, highest effort. It reopens the #8 rejection of the clay mannequin, but it is the only open route that covers every Competition Lift.
4. **Mixamo, rendered to WebM/GIF loops only.** The royalty-free grant is verified. The raw-file and catalogue limits are **not verified**. Don't ship FBX/GLB, and don't commit raw files.
5. **Wikimedia Commons, file by file.** Licence verified per file. Tiny, inconsistent GIFs; last resort (e.g. the public-domain Muscle-up.gif).
6. **free-exercise-db / wrkout images: rejected.** Verified as scraped, not licensed.

Whatever the mix, the #13 conditions still make sense. Keep third-party media out of the public repo where possible: fetch it at build time, or link it from wger's server. Record each item's licence and author next to the Exercise in the catalog.
