# Can pose estimation judge pull-up and dip validity from a phone video?

Research for issue #3. Researched on 2026-12-10. Versions and prices are as of that date.

## Answer in short

**Yes, with caveats.** A server-side Python pipeline can produce Rep / No Rep Verdicts for pull-ups and dips. It runs a pose model over every frame, then applies deterministic geometric rules to the keypoint tracks. Three gaps need design work on top of an off-the-shelf model:

1. **No body-pose model outputs a chin point.** You need a face-aware model, or a proxy built from the mouth landmarks.
2. **No pose model detects the bar.** You infer it from the hands, find it with classical line detection, or have the athlete mark it once.
3. **Published joint-angle accuracy is ±10–16° at the elbow,** too coarse for a fixed "full extension" threshold near the limit. The Verdict needs a tolerance band that produces "uncertain, review the frame" instead of guessing.

No published study validates pose-based chin-over-bar or dip-depth judging against human judges. oritank's own reference video set (listed under "Not yet specified" on the map, #1) is the only way to measure Verdict accuracy.

**Recommendation:** run MediaPipe Pose Landmarker (Heavy) or RTMPose/RTMW via `rtmlib` server-side, both Apache-2.0. A deterministic rule engine produces the Verdict. A vision LLM, if used, only writes an explanation, never the Verdict. Avoid Ultralytics YOLO unless the project accepts AGPL-3.0. Details and risks follow.

---

## 1. What each rule needs to see

The exact rule wording belongs to issue #2 (Final Rep / FNSL Rulesets). This section uses the summary given for this ticket.

| Lift | Criterion | Keypoints needed | Extra information needed |
|---|---|---|---|
| Pull-up | Chin over bar at top | **Chin** (or a proxy), plus the bar's height in the frame | Bar position |
| Pull-up | Full elbow extension at bottom | Shoulder, elbow, wrist on both sides | Threshold or per-athlete calibration |
| Dip | Shoulder below elbow at bottom | Shoulder, elbow, on the camera-facing side at least | None |
| Dip | Lockout at top | Shoulder, elbow, wrist | Threshold or calibration |

Segmenting reps (finding each top and bottom) needs the same keypoints over time: wrist-to-shoulder distance or elbow angle minima and maxima.

### Keypoint availability per model

| Model family | Keypoint set | Shoulder / elbow / wrist | Chin |
|---|---|---|---|
| MediaPipe Pose Landmarker | 33 landmarks: 0 nose, 9/10 mouth corners, 11/12 shoulders, 13/14 elbows, 15/16 wrists, 17–22 pinky/index/thumb [1] | Yes | **No.** Closest are the mouth corners (9, 10). |
| MediaPipe Face Landmarker | 478 3D face landmarks, Python supported [2] | — | Yes, in the face mesh. It needs a visible face and runs as a second model. |
| Ultralytics YOLO26-pose | 17 COCO keypoints: nose, eyes, ears, shoulders, elbows, wrists, hips, knees, ankles [3] | Yes | **No.** Nose only. |
| RTMPose (body, 17 or Halpe26) | COCO-17 / Halpe-26 [4] | Yes | No |
| RTMW / RTMPose whole-body | COCO-WholeBody, 133 points: 17 body, 6 feet, 68 face, 42 hands [4][5] | Yes | The 68-point face set includes a jaw contour (standard 68-point layout; COCO-WholeBody's own docs give only the counts [5]). |

**Chin options**, from cheapest to most robust:
- (a) Proxy: the mouth-corner midpoint plus an offset scaled by the nose–mouth distance. Simple, but it adds error right at the threshold.
- (b) Run MediaPipe Face Landmarker on a head crop at the candidate top frames only.
- (c) Use a whole-body model (RTMW) that outputs a jaw contour directly.

*My inference, not from a source:* (b) or (c) are worth the cost, because the top frames are where the Verdict is decided.

## 2. Bar detection

None of these pose models detects equipment. The options:

1. **Hands as the bar's anchor.** During a pull-up the hands are on the bar. MediaPipe gives wrist, index, pinky and thumb landmarks per hand [1], and RTMW gives 21 hand points per hand [4]. A line fitted through the knuckle points (index/pinky) over the dead-hang frames approximates the bar's top edge. Gap: the wrist sits *below* the bar, so use the finger points or an offset. *Inference; to be validated on the reference set.*
2. **Classical line detection.** OpenCV's Canny edge detector plus the Hough transform (`HoughLinesP`) finds long straight segments. It works when the bar is seen side-on as a horizontal line, which is the front view. It fails when the camera looks along the bar (pure side view: the bar is a dot) or in cluttered rigs.
3. **Open-vocabulary detector.** Ultralytics YOLOE detects classes given as text prompts at inference time, but its docs warn that "rare categories are the weak spot" [6]. It is also AGPL (see §6).
4. **Athlete marks the bar once** on the first frame in the PWA (a tap or a drag line), and the server refines it with (1) or (2). This is the cheapest robust option and also tells the athlete what the judge "sees". *Recommendation, not from a source.*

Dips need no equipment detection: "shoulder below elbow" compares two body keypoints.

## 3. Camera-angle requirements

Evidence:
- **The view decides which limb is reliable.** Wade et al. (PLOS ONE 2023) compared single-camera 2D markerless capture with 15-camera marker-based capture. Limits of agreement for the **occluded-side** hip and knee in the sagittal view were **double** those of the camera-side joints. Camera-side sagittal angles were "near or within marker-based error values" [7].
- **Frontal vs lateral placement changes keypoint accuracy.** A 2026 benchmark of 10 pose models (MediaPipe, YOLO26m, RTMPose-M, RTMO-M, ViTPose and others) found a mean PCK of 0.947 for frontal camera placement versus 0.719 for lateral placement in its upper-limb task [8].
- **MediaPipe's model card puts these out of scope:** multiple people, people more than 4 m from the camera, and frames where the head is not visible [9]. Its evaluation set used people 2–4 m from the camera [10].

Proposed filming guidance (*inference from the geometry, to test on the reference set*):
- **Pull-up: front or back view, lens at bar height, 2–4 m away, whole body and bar in frame.** The bar shows as a line, both elbows show for extension, and chin-vs-bar becomes a vertical comparison. Camera height matters. If the chin sits a depth offset *d* behind or in front of the bar plane and the camera looks up at an elevation angle θ, the apparent vertical error is about *d*·tan θ. For example, 10 cm × tan 15° ≈ 2.7 cm, the same order as a marginal rep.
- **Dip: side view, lens at about shoulder/elbow height at the bottom position, 2–4 m away.** Depth (shoulder vs elbow) and lockout are sagittal-plane movements, so judge the camera-facing arm and treat the far arm as low confidence [7].
- One athlete in frame, with the head always in frame [9].

These choices feed the open "Filming guidance" item on the map (#1).

## 4. Accuracy evidence

### Keypoint accuracy (general benchmarks)

| Model | Metric | Figure | Source |
|---|---|---|---|
| BlazePose GHUM Heavy / Full / Lite | PCK@0.2 on HIIT images | 97.5 / 95.7 / 93.5 (AlphaPose R50: 96.0) | MediaPipe docs v0.10.14 [10] |
| MediaPipe Pose (Heavy) | PCK@0.2 fairness subsets | avg 94.2% across 14 regions; 93.6% across skin tones; human baseline 97.5% | Model card [9] |
| YOLO26 n / s / m / l / x-pose | COCO mAP pose 50-95 | 57.2 / 63.0 / 68.8 / 70.4 / 71.6 | Ultralytics docs [3] |
| RTMPose t / s / m / l (AIC+COCO) | COCO AP | 68.5 / 72.2 / 75.8 / 76.5 | MMPose RTMPose README [4] |
| RTMW-l / x (384×288) | COCO-WholeBody AP | 70.1 / 70.2 | MMPose RTMPose README [4] |
| 10 models incl. RTMO-M, YOLO26m | PCK (upper-limb task) | RTMO-M 0.921 best; YOLO26m 0.896, "best accuracy–throughput trade-off" | Gonçalves & Rocha 2026 [8] |

These benchmarks use different datasets and metrics, so the numbers are **not comparable across rows**.

### Joint-angle accuracy (what the Verdict actually uses)

- Elbow flexion/extension errors were **13–16°** across the 10 models, which the authors attribute mainly to wrist localisation uncertainty. They say angle outputs "require additional filtering or 3D lifting" before clinical use [8].
- Camera-side sagittal angles can approach marker-based error; occluded-side angles are about twice as bad [7].

**Consequence:** a fixed threshold such as "elbow ≥ 170° = locked out" will misjudge reps that end close to it. Three mitigations (*inference*):
- Use per-athlete calibration (the athlete's own maximum extension, from a dead hang or a support hold).
- Smooth temporally across frames.
- Output **three states, not two**: Rep, No Rep, or *uncertain*, where uncertain means the margin is inside the error band and the Verdict screen shows the frame.

### Rep judging specifically

- **No peer-reviewed validation of pose-based chin-over-bar or dip-depth judging against human judges was found.** The closest work is repetition counting and exercise classification, which is a much easier task than validity judging.
- **There is direct evidence that vision LLMs are weak at repetition counting.** On PushupBench (446 clips), "the best frontier model achieves 42.1% exact accuracy; open-source 4B models score ~6%" [11]. RepProbe reports that counting accuracy "collapses at high counts" across the video LLMs it tested [12].

## 5. Approaches compared

| Approach | Runs server-side in Python | Chin | Bar | Determinism / explainability | Licence | Verdict fit |
|---|---|---|---|---|---|---|
| **MediaPipe Pose Landmarker** (+ Face Landmarker) | Yes: `pip install mediapipe`, VIDEO mode processes every decoded frame [1]. v1.3.0, uploaded 2026-12-03 [13] | Via Face Landmarker or proxy | External | High: keypoints → rules | Apache-2.0 [9][13] | **Good** |
| **RTMPose / RTMW via `rtmlib`** | Yes: ONNXRuntime/OpenCV/OpenVINO, no PyTorch or MMCV needed [4]. rtmlib 0.0.16 (2026-08) [14] | RTMW jaw points | External, but hand points help | High | Apache-2.0 code [14]. COCO-WholeBody annotations are "research and non-commercial use" only [5], which affects the weights' provenance | **Good**, and the best keypoint set for this task |
| **MMPose** (full framework) | Yes, but heavy (PyTorch, MMCV) | As above | — | High | Apache-2.0 | Avoid as a dependency: last release v1.3.2 on 2024-07-12, last push 2025-08 [15]. Use rtmlib instead |
| **Ultralytics YOLO26-pose** | Yes: `ultralytics` 8.4.231 (2026-12-08) [16] | No (nose only) | YOLOE text prompt possible [6] | High | **AGPL-3.0**, or an Enterprise licence for closed source [3] | Technically fine. Licence is the blocker unless oritank is published under AGPL |
| **Vision LLM** (Gemini video; other LLMs given frames as images) | Yes, as an API call | Implicit | Implicit | **Low**: non-deterministic, no geometry | Proprietary API | **Poor as the judge.** Gemini samples video at **1 fps by default**, configurable up to 24 fps, and the docs warn the default "may miss details in videos with rapid motion" [17]. Counting benchmarks are weak [11][12] |
| **Hybrid**: pose + rules decide; an LLM explains | Yes | — | — | Verdict is deterministic, explanation is prose | Mixed | **Recommended if an explanation is wanted** |

## 6. Latency and cost

A Lift Video of one set is assumed to be 10–60 s at 30–60 fps, so roughly 300–3,600 frames. Verdicts are post-upload, so tens of seconds of processing is acceptable.

- **RTMPose-m:** 11.06 ms per crop on ONNXRuntime, i7-11700 CPU, plus a person detector [4]. That is roughly 20–40 s of CPU for a 1,800-frame clip *(my arithmetic)*. A GPU with TensorRT FP16 takes 2.29 ms per crop [4].
- **YOLO26n-pose:** 40.3 ms per frame on CPU ONNX at 640 px; 1.8 ms on a T4 with TensorRT [3].
- **MediaPipe:** no official server-CPU latency is published. The model card reports about 4 FPS for Heavy on Pixel 3 CPU and about 19 FPS on GPU [9]. **Server throughput is unverified** and needs a spike.
- **Practical levers:** sub-sample to 30 fps for tracking, then re-run at full rate or with the face model only around the detected top and bottom frames.
- **Vision LLM cost (Gemini):** about 100 tokens per second of video at default low resolution and 1 fps [17]. Paid-tier input prices are `gemini-2.5-flash-lite` $0.10/M, `gemini-3.1-flash-lite` $0.25/M, and `gemini-3.8-flash` $0.75/M through 2026-12-31, rising to $1.50/M from 2027-01-01 [18]. A 30 s clip at 1 fps is about 3k tokens, a fraction of a cent. At 24 fps it is roughly 24× the visual tokens: still cents, but slower. *My arithmetic.*

Pose models cost only CPU time. A small CPU worker is enough for one athlete.

## 7. Recommendation

1. **Pipeline (server-side, Python):**
   1. Decode the video and extract keypoints per frame. Start with **RTMW via rtmlib**: body, hand and jaw points in one model, Apache-2.0 code. Fall back to **MediaPipe Pose Landmarker Heavy + Face Landmarker on the top frames**.
   2. Apply temporal smoothing.
   3. Segment reps from elbow-angle and wrist–shoulder-distance extrema.
   4. Locate the bar: the athlete's one-tap mark, refined by finger keypoints at dead hang or by Hough lines.
   5. Run the per-criterion rule checks with margins.
   6. Output a Verdict of Rep, No Rep or *uncertain*, with the failing rule and its frame.
2. **Filming guidance is part of the feature, not an afterthought:** pull-ups from the front at bar height, dips from the side at elbow height, one person, head in frame, 2–4 m away (§3).
3. **Do not make a vision LLM the judge.** At most, it writes a human-readable explanation from the computed measurements and frames.
4. **Before committing to a model, run a spike:** compare RTMW and MediaPipe on the athlete's reference video set (valid reps plus deliberate No Reps), and report agreement with the athlete's own judging per criterion.

## 8. Risks and open questions

- **No external validation exists** for this exact judging task. Accuracy is unknown until the reference set is scored. Depends on: the reference video set item on #1.
- **Threshold criteria near the limit.** Elbow-angle error of 13–16° [8] means borderline lockouts cannot be judged reliably. The *uncertain* state and per-athlete calibration are mandatory, not polish. Issue #10 (v1 Verdict coverage and accuracy) should set the acceptable rate.
- **Chin detection at the top frame.** The head can be tilted back, partly hidden behind the bar or arms, or motion-blurred. MediaPipe treats a non-visible head as out of scope [9].
- **Rule semantics.** Whether "chin over bar" means above the top edge or above the centre line, and whether "shoulder below elbow" uses the shoulder joint centre or the top of the shoulder, must come from the Rulesets (#2). Pose keypoints are joint-centre approximations, so the rule engine may need offsets.
- **Weights licensing.** rtmlib code is Apache-2.0, but whole-body weights are trained on COCO-WholeBody, whose annotations are marked research and non-commercial use only [5]. This is fine for a personal v1; revisit if oritank becomes a commercial product. Ultralytics is AGPL-3.0 [3].
- **MMPose is stagnant** (no release since 2024-07 [15]). Depend on rtmlib or plain ONNX files, not the MMPose framework.
- **Gemini model names and prices change often.** Gemini 3.8 Flash's price doubles on 2027-01-01 [18].
- **Unverified:** MediaPipe's server CPU throughput, and whether finger keypoints locate the bar accurately enough. Both are spike items.

## Sources

1. MediaPipe Pose Landmarker guide — https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker
2. MediaPipe Face Landmarker guide — https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker
3. Ultralytics Pose task docs (YOLO26-pose table, licensing FAQ) — https://docs.ultralytics.com/tasks/pose/
4. MMPose RTMPose project README (RTMPose, Halpe26, RTMW, rtmlib, latency) — https://github.com/open-mmlab/mmpose/tree/main/projects/rtmpose
5. COCO-WholeBody dataset repo and `data_format.md` (133 keypoints, licence) — https://github.com/jin-s13/COCO-WholeBody
6. Ultralytics YOLOE docs — https://docs.ultralytics.com/models/yoloe/
7. Wade L. et al., "Examination of 2D frontal and sagittal markerless motion capture: Implications for markerless applications", PLOS ONE 2023, doi:10.1371/journal.pone.0293917 — https://pmc.ncbi.nlm.nih.gov/articles/PMC10635560/
8. Gonçalves A., Rocha C. D., "Benchmarking Markerless Vision-Based Human Pose Estimation with an Upper-Limb Rehabilitation Exoskeleton", Robotics 15(11):212, 2026 — https://www.mdpi.com/2218-6581/15/11/212
9. MediaPipe Pose Landmarker (Heavy) model card, BlazePose GHUM 3D, Google 2021 — https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Heavy
10. MediaPipe Pose legacy docs, quality evaluation table (tag v0.10.14) — https://github.com/google-ai-edge/mediapipe/blob/v0.10.14/docs/solutions/pose.md
11. Li S. et al., "PushupBench: Your VLM is not good at counting pushups", arXiv:2604.23407, 2026 — https://arxiv.org/abs/2604.23407
12. Khoshnoodi M., Bargal S. A., "RepProbe: Can Video Language Models Count Repeated Actions?", arXiv:2610.18844, 2026 — https://arxiv.org/abs/2610.18844
13. PyPI `mediapipe` (1.3.0, 2026-12-03, Apache-2.0) — https://pypi.org/project/mediapipe/
14. rtmlib repo / PyPI (0.0.16, Apache-2.0) — https://github.com/Tau-J/rtmlib
15. MMPose repo, latest release v1.3.2 (2024-07-12) — https://github.com/open-mmlab/mmpose/releases
16. PyPI `ultralytics` (8.4.231, 2026-12-08, AGPL-3.0) — https://pypi.org/project/ultralytics/
17. Gemini API video understanding docs — https://aistudio.google.com/docs/video-understanding
18. Gemini API pricing — https://aistudio.google.com/docs/pricing
