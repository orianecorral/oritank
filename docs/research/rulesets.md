# Streetlifting rulesets: validity criteria and camera observability

Research for issue #2. Question: what do the Final Rep and FNSL rulesets require for each lift (weighted pull-up, weighted dip, squat, muscle-up), and which of those requirements can a phone camera see?

## Sources

Both are primary sources: the federations' own rulebooks. The athlete keeps local copies. They are **not committed** because they are copyrighted and this repo is public. Rules below are paraphrased, with only short quotes.

| Short name | Document | How it is cited |
|---|---|---|
| **FR** | FinalRep Streetlifting Official Rulebook, English (original), Version 27.1, valid from 01.01.2027 | `FR p.N` uses the printed page number, which matches the PDF page, plus the section or item number |
| **FNSL** | Règlement Fédération Nouvelle de Street-Lifting, "mis à jour en mars 2026" (French) | `FNSL §N, pdf p.N`. The pages are not numbered, so the page is the PDF page |

My translations of the FNSL text are marked *(tr.)*.

## Observability legend

| Tag | Meaning |
|---|---|
| **ONE** | Observable from one ordinary phone angle (side-on, whole body in frame) |
| **ANGLE: x** | Observable only from a specific angle, or needs framing or resolution beyond a plain side shot. *x* names the angle |
| **NO** | Not observable on video: verbal commands, timing against an off-camera clock, equipment specifications, judge procedure |

Assumptions:
- The "default" phone angle is a **side view perpendicular to the bar or handles, at roughly hip-to-shoulder height**. Every depth and height figure in FR is drawn from this angle: chin height in Fig. 13–15 (p.33–34), dip shoulder and hip depth in Fig. 16–19 (p.38–39), and squat depth in Fig. 20 (p.43).
- Commands are tagged NO because a camera does not see them. An audio track could pick up a spoken "Go!" or "Box!" in principle. That is out of scope here, and it would not work in a gym unless someone calls the commands.
- Being visible is not the same as being measurable. Several criteria are visible from the right angle but are left to the judges' discretion: "excessive", "minimal", "to the athlete's advantage". These are tagged *(judgement)*.

## Cross-cutting rules (all lifts)

| Topic | Final Rep | FNSL | Difference | Camera |
|---|---|---|---|---|
| Panel and aggregation | 3 platform judges: a front judge, who gives the signals, and 2 side judges (FR p.19 §4.1a). Unanimity is needed (3:0) **except** a 2:1 majority on dip shoulder depth and on squat lockout and depth (FR p.20 §4.2b–c) | 3 judges at different positions. Valid with ≥2 white cards (FNSL §10.1, pdf p.9). Three criteria give **automatic 3 reds**: muscle-up elbows not passing together, pull-up chin not over the bar, and any command not respected (§10.1 a–c) | Opposite defaults: FR is strict (one red fails) with a few majority criteria. FNSL is majority-based with a few strict criteria | n/a. This affects how a verdict model should combine per-criterion results |
| Time to start | 60 s after "Platform ready!" (FR p.5 §1j) | 1 min after "barre chargée" to get the first command (FNSL §9.2, pdf p.8; repeated in each lift's §a) | Same length, different trigger | NO (off-camera clock) |
| Signals | Muscle-up, pull and dip: "Go!" then "Box!". Squat: "Squat!", then "Rack!" or "Replace!" (FR p.20 §4.1k; procedures in §6) | "start" (or an equivalent phrase) then "box". Squat: "start" or "squat", then "rack" (FNSL §11.x a, f/h/j) | Wording only. Both: starting before the signal or leaving before the end signal invalidates the attempt | NO (the athlete's response to the end signal is visible, e.g. coming down early. The command itself is not) |
| Clothing for judgeability | Dip: dark clothing that hides shoulder or hip depth can be scored "no rep" (FR p.35 §6.5.5). Squat: hip crease hidden by top or wrinkled pants → "no rep" (FR p.40 §6.6.5) | Clothing must keep key joints visible. Shorts or leggings must keep the knee visible (FNSL §3 and §3.2, pdf p.3–4) | FR states explicit no-rep consequences | The constraint applies to the camera too: occluded landmarks mean "cannot judge" |
| Equipment specs | Licensed belts and sleeves, dimensions, fabric % (FR §3, p.10–18) | Belt with 3–5 carabiners, sleeve thickness ≤7 mm, lifting belt ≤13 mm (FNSL §4, pdf p.5–6) | Many detail differences | NO |

---

## Weighted pull-up ("Pull" in FR, "Traction" in FNSL)

| Criterion | Final Rep (FR p.30–34 §6.4) | FNSL (§11.2, pdf p.12–14) | Difference | Camera |
|---|---|---|---|---|
| Grip type | Chin-up (supinated) or pull-up (pronated). Can change between attempts. Thumb wrap optional, but the other fingers must grip. Semi-false grip allowed | Pronated or supinated. **Mixed grip forbidden**. Width free | FNSL names the mixed-grip ban. FR's "no other grip" covers it implicitly | Supination vs pronation: ANGLE: front or close-up of the hands. Thumb and fingers: NO in practice (too small or occluded) |
| Weight placement | Belt on the hip. No placement rule for the plates | Weight **must hang between the legs**. Height free | FNSL-only rule | ONE (side view) |
| Start position | Elbows fully extended (180°), completely free-hanging, no pulling during the swing. Front judge waits up to 5 s, then calls "Box!" (§6.4.3–4) | Feet off the box, **scapulae fully relaxed**, **legs straight**, no swing (§11.2d) | FNSL also requires straight legs and relaxed scapulae at start | Elbow lockout and swing: ONE. Scapula relaxation: ANGLE: rear or rear-oblique (*judgement*) |
| Height to reach | Chin "visible (vertical and horizontal) above the top of the bar" (§6.4.6, Fig. 13–15). Fail = red card, 3:0 | Chin must completely pass the bar's height. It need not touch the bar. Tolerance <5 cm chin-to-bar distance "dans le plan frontal" (§11.2g) *(tr.)*. Failing it gives **automatic 3 reds** | FNSL states an explicit 5 cm horizontal tolerance. FR uses a "visible both ways" test drawn from side photos, and Fig. 15 handles facial hair | ANGLE: strict side view at bar height. Needs bar, chin and the bar's top edge in frame. A rack upright can block the view (Fig. 14) |
| Kipping / kicking | Excessive pelvic tilt or leg kick that helps clear the bar → invalid. A minimal, non-sudden knee or hip change is allowed. No sudden kip before the pull (§6.4 invalid #2) | Knee and hip flexion penalised, with slight tolerance if it doesn't create obvious swing at the end of the rep (§11.2f) | Similar intent. FNSL tolerance is framed as "no flagrant swing" | ONE (side) *(judgement)* |
| Downward motion during the pull | Reversal after the concentric starts and before height → invalid. Shoulder is the reference. A short pause is allowed (#3, "Downward motion I") | Any downward movement in the concentric → invalid (§11.2e) | FR explicitly allows a pause and names the shoulder as reference | ONE (side). Track shoulder height over time |
| Scapular "rebound" after start | Any scapula elevation or retraction after "Go!" → invalid. Small plate movement from breathing or bracing is OK (#4, "Downward motion II") | "Rebond" (scapular depression or back release after "start" to use the stretch reflex) forbidden. Breathing tolerated (§11.2e) | Same idea, different wording. FR names elevation/retraction, FNSL names depression | ANGLE: rear or rear-oblique for the scapulae. Side view shows only a proxy: plate or belt dropping |
| Finish | Return to the start position (extended), wait for "Box!", swing back to the box (§6.4.7) | Hang with arms extended, wait for "box", then return to the box (§11.2h) | Same | Extension: ONE. Waiting for the signal: NO |
| Commands | "Go!" / "Box!". Missing or ignoring one → invalid (#5) | "start" / "box". Not respected → automatic 3 reds (§10.1c) | Same effect | NO |

## Weighted dip

| Criterion | Final Rep (FR p.35–39 §6.5) | FNSL (§11.3, pdf p.14–15) | Difference | Camera |
|---|---|---|---|---|
| Setup | Dip-bar width is declared in the app before the flight (FR p.8 §2c) | Bar spacing is the athlete's choice (§11.3) | n/a | NO |
| Weight placement | No rule | Weight **must hang between the legs** (§11.3b) | FNSL only | ONE |
| Start position | Elbows fully extended (180°) in support. Hips almost fully extended. Legs slightly bent or straight, but the knee angle may change only minimally. No starting during the swing. 5 s rule, then "Box!" (§6.5.2–4) | Arms straight with full elbow extension. **Weight stabilised** before starting (§11.3c) | FR also constrains hip and knee posture | ONE (side) |
| Shoulder depth | Highest point of the **back shoulder** visibly lower than the highest point of the **elbow** (§6.5.5, Fig. 16–18). **2:1 majority** criterion (p.20 §4.2b) | Top of the **posterior deltoid** below the line parallel to the floor through the **point of the elbow** (§11.3d) | Essentially the same landmark test. FR's version is judged by majority | ANGLE: true side view at shoulder height. An elevated or low camera skews the horizontal line. Elbow sleeves and dark long sleeves blur the landmarks (Fig. 16, 18) |
| Hip depth | Highest point of the **bottom of the weight belt** visibly lower than the highest point of the **dip handles** (§6.5.5, Fig. 19). Both depths must be reached before the concentric starts (#4) | Hips must go **lower than the palm of the hand**, with **L5** as the reference (§11.3d) *(tr.)* | **Different landmark**: FR uses the belt edge (an equipment marker) against the handle top. FNSL uses the L5 vertebra against the palm | ANGLE: side view at handle height. FR's belt edge is easier for a camera than FNSL's L5, which is an anatomical estimate. A light-coloured top is recommended so the belt shows |
| Lockout | Full elbow extension (180°) after the concentric (#2) | Arms straight (full elbow extension) and load stable to get "box" (§11.3h) | Same | ONE (side) |
| Downward motion | Concentric reverses before completion → invalid. Reference: belt bottom and rear delt. Short pause allowed (#7) | Any downward movement during the concentric → invalid (§11.3e) | FR allows a pause | ONE (side) |
| Leg / knee | Kipping or kicking that helps finish → invalid. Minimal non-advantageous change OK (#5) | Knee flexion tolerated if it **does not change** during the rep (§11.3f) | FNSL is a stricter "constant angle" test | ONE (side) |
| Loss of control | Excessive spinal hyperextension and loss of control of the weight. Touching the box before "Box!" → invalid (#6) | **No contact at all** between the leg (knee to foot) and the plates → invalid (§11.3g) | Different definitions. FNSL's is concrete | FR: ONE *(judgement)*. FNSL leg-plate contact: ANGLE: side, with plates and shins unoccluded |
| Commands | "Go!" / "Box!" (#8) | "start" / "box" | Same | NO |

## Squat

| Criterion | Final Rep (FR p.40–43 §6.6) | FNSL (§11.4, pdf p.15–18) | Difference | Camera |
|---|---|---|---|---|
| Bar and grip | Bar horizontal across the shoulders. Thumb optional, but all fingers touch the bar. Hands anywhere within or on the inner collars. High or low bar both allowed. Face the front of the platform (§6.6.2) | Same hand and thumb rules. Hands anywhere across the bar. Bar height free **as long as it does not touch the triceps** (exaggerated low bar forbidden, with figure) (§11.4, §11.4b) | FNSL adds the triceps-contact rule | Bar position: ONE (side). Triceps contact and fingers: ANGLE: rear or rear-oblique, close |
| Start position | Standing motionless and upright (slight deviation OK) with knees locked, then "Squat!" (arm down plus voice). Knees not extended → "Replace!" (§6.6.3–4) | Knees locked. **No excessive forward torso lean** (judges' discretion) (§11.4b) | FNSL adds a torso-lean rule | Knee lock and stillness: ONE (side). Torso lean: ONE *(judgement)* |
| Depth | Surface of the thigh **at the hip joint** lower than the **top of the knee**. Parallel is invalid (Fig. 20). **2:1 majority** | Top of the femoral head (identified by the hip crease) lower than the top of the knee (§11.4d) | Same standard | ANGLE: side view at about knee or hip height. A high camera makes squats look deeper. Needs a visible hip crease (FR: top tucked in, tight pants) |
| Lockout | Full knee extension (180°) after the concentric. **2:1 majority** (#2) | Knees locked and stable to get "rack" (§11.4j) | Same | ONE (side) |
| Pauses | No pause rule. "Double rocking movement at the lowest point" → invalid (#4) | **No pause during the descent** once the knees unlock ("pre-hinge" tolerated at the start). A pause at the bottom is allowed but strongly discouraged (§11.4e) | FNSL bans a mid-descent stop. FR bans a double bounce at the bottom | ONE (side). Needs hip-height velocity over time |
| Downward motion | Downward movement during the concentric → invalid (#4) | Bar descends during the drive → invalid even if completed (§11.4f) | Same | ONE (side) |
| Foot movement | Rolling between ball and heel allowed. The procedure says "lateral movement of the feet is allowed" (§6.6.5), **but** invalid #6 forbids moving the feet "forward, backward or sideways" | **No movement of the feet at all** during the rep (§11.4g) | FR is **internally inconsistent** on sideways movement (p.40 vs p.42). Most likely reading: a heel/ball roll or lateral *rolling* is OK, a step is not. FNSL is stricter | Forward/back: ONE (side). Sideways: ANGLE: front |
| Arm / thigh contact | Elbows or upper arms supporting on the thighs → invalid. A light touch is OK if it doesn't help (#8) | Forearm–thigh contact may be penalised if it helped (§11.4h) | Different body part named | ONE (side) *(judgement)* |
| Spotters | Spotter touching the bar or athlete between the signals → invalid (#7) | Not listed as a validity criterion (early spotter intervention gives a 4th attempt, §9.1) | FR only | ONE, if the spotters are in frame |
| Dropping the bar | Dropping or throwing it → invalid plus a ban: one hand off = 1-year ban, both hands and back = 2 years (#9) | Must not drop the bar in any way. Must stay under it and re-rack with the spotters. Breach → DQ and a ban to the end of the next season (§11.4i) | Ban lengths differ | ONE (but not relevant for training analysis) |
| Commands | "Squat!" / "Rack!" / "Replace!" (#3) | "start"/"squat" / "rack" | Same | NO |

## Muscle-up

FR splits this into **Bar Muscle Up** (men; women on request) and **Ring Muscle Up** (women) (FR p.23 §6.1). FNSL requires a **bar** muscle-up for men and lets women choose bar or rings (rings ⌀28 mm) (FNSL §11.1, pdf p.10).

| Criterion | Final Rep (BMU FR p.23–26 §6.2; RMU p.27–29 §6.3) | FNSL (§11.1, pdf p.10–12) | Difference | Camera |
|---|---|---|---|---|
| Grip | BMU: pronated. **Semi-false grip allowed**. **False grip invalid** = a wrist *or forearm* touching the bar (BMU #2). RMU: false grip allowed | Bar: pronated, thumb must wrap. **False grip forbidden** (any part of the wrist touching the bar). "Strong grip" tolerated. Rings: any grip, false grip recommended (§11.1c) | FNSL requires a thumb wrap on the bar | Wrist/forearm contact: ANGLE: close side view of the hands, hard at phone resolution. Thumb: NO in practice |
| Weight placement | No rule | In front of or between the legs, at any height (§11.1b) | FNSL only | ONE |
| Start position | BMU: on the box, elbows fully extended (180°). Knees may bend slightly to achieve this. Elbows must stay extended leaving the box (§6.2.2–3). RMU: elbows 180°, completely free-hanging, no pulling during the swing, 5 s rule (§6.3.3–4) | Weight placed correctly. Arms straight with full elbow extension. **Scapulae fully relaxed**. **Bar: one foot off the box and one on it**. Rings: free-hanging, no swing. Grip correct (§11.1c) | Different start mechanics for the bar version: FR starts from the box, FNSL from a one-foot stance | Elbows and foot on the box: ONE (side). Scapulae: ANGLE: rear (*judgement*) |
| Swing | BMU: may **swing forward and then directly start the pull** (§6.2.3). RMU: must not start the pull during the swing | Rings: no swing at start. Bar: no explicit swing allowance | FR's BMU explicitly allows a forward swing | ONE (side) |
| Kipping / hip break | Excessive pelvic tilt, spinal hyperextension or leg kick → invalid. Minimal, non-sudden change OK. No sudden kip before the pull (BMU #4, RMU #2) | Knee or hip kipping forbidden. A sudden or large **hip break >60° flexion** is penalised. Slight knee-flexion tolerance (§11.1d) | FNSL gives a **numeric threshold** (60° hip flexion) | ONE (side). The hip angle can be measured with pose estimation |
| Transition: elbows together | "Chicken wing" (elbows clearing one after the other) → invalid. An asymmetric but non-chicken-wing transition is **valid** (Fig. 7–12) | Elbows must pass over the bar **simultaneously**. Breaking this gives **automatic 3 reds** (§10.1a, §11.1e) | FNSL wording ("simultaneously") is stricter than FR's (which tolerates an asymmetric transition) | ANGLE: front or rear (both elbows visible). A side view hides the far elbow |
| Transition: continuity | Reversal after the concentric starts and before lockout → invalid (shoulder as reference). **Short pause on the bar allowed. Chest may touch the bar** (BMU #6). RMU: the transition phase is exempt from the downward-motion rule (RMU #4) | Transition must be one movement. **Any re-descent of the elbows** during the transition → invalid (§11.1e) | FNSL's is stricter | ONE (side). Track shoulder or elbow height |
| Legs in transition | Loss of control of the weight or legs, even after clearing the bar → invalid (BMU #5, RMU #3) | Legs may drift forward in the transition, but not excessively (§11.1e) | Different framing | ONE (side) *(judgement)* |
| Hand width | No rule | Must stay the same throughout (§11.1e) | FNSL only | ANGLE: front |
| Scapular rebound | RMU only: any scapula elevation or retraction after "Go!" → invalid (RMU #5) | Not stated for the muscle-up | FR only, rings only | ANGLE: rear |
| Lockout | Full elbow extension (180°) on top of the bar or rings (BMU #7, RMU #6) | Must wait above the bar with full elbow extension for "box". Coming down early → invalid (§11.1f) | Same | ONE (side) |
| Finish | Swing or return to the box after "Box!" | Must get back onto the box (§11.1f) | Same | Return: ONE. Signal: NO |
| Fail | Cannot get over the bar or rings (#1) | n/a (implicit) | n/a | ONE |
| Commands | "Go!" / "Box!" (BMU #8, RMU #7) | "start" / "box". Starting early or after the minute → invalid (§11.1a) | Same | NO |

---

## Key takeaways for camera judging

1. **One side view covers most of it.** The depth, height, lockout, downward-motion, kipping and foot-movement criteria for all four lifts are all side-view tests. FR's own reference figures are side photos.
2. **Height of the side camera matters.** Every threshold is a horizontal comparison: shoulder vs elbow, belt vs handle, hip crease vs knee, chin vs bar. A tilted or high/low camera biases the verdict. That points to a "camera at landmark height, perpendicular" setup rule.
3. **Criteria that need a second angle:** muscle-up elbows passing together (front or rear), scapular rebound or relaxation (rear), sideways foot movement (front), hand width and grip type (front or close-up).
4. **Not observable on video:** commands and signals, the 60 s and 1 min clocks, thumb wrap and finger contact (in practice), and all equipment specifications.
5. **Federation differences that change the verdict logic:**
   - Aggregation: FR is strict with a few majority criteria. FNSL is majority with automatic-fail criteria.
   - Dip hip depth uses a different landmark: belt edge vs handle in FR, L5 vs palm in FNSL.
   - Squat pause rules: FNSL bans pausing on the way down, FR bans a double bounce at the bottom.
   - FNSL adds a 5 cm chin tolerance, a 60° hip-break limit, weight between the legs, and a constant knee angle on the dip.
   - FR allows a forward swing before the bar muscle-up pull.
6. **Ambiguity to flag:** FR §6.6.5 allows lateral foot movement in the squat but invalid reason #6 forbids sideways movement (p.40 vs p.42).

## Not covered

- FNSL "only" single-lift events, age categories and FR Underground events: their lift criteria are the same.
- The FR YouTube example links (valid and invalid reps) were not watched. They are a likely source of labelled test clips for a later ticket.
