/**
 * The pose model: 33 body points per image, worked out on the phone, away from the screen's own
 * thread. Loaded only when a video is analysed (about 20 MB, then kept by the service worker for
 * offline use, see vite.config.ts).
 *
 * The library and `pose_landmarker_lite.task` are from Google MediaPipe, under Apache-2.0.
 *
 * MediaPipe's library reports its use to Google. `noMetrics` in vite.config.ts takes that
 * address out of the build, so nothing about the Athlete's videos goes anywhere.
 *
 * It runs on the processor: on the graphics chip it is faster, but it lost the body on real
 * videos and made up reps.
 */
import { PoseLandmarker } from "@mediapipe/tasks-vision";
import loader from "@mediapipe/tasks-vision/vision_wasm_module_internal.js?url";
import wasm from "@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url";
import model from "./pose_landmarker_lite.task?url";
import type { Point } from "./types";

/** One image to look at, `ms` into the video: each one later than the one before. */
export type Ask = { image: ImageBitmap; ms: number };
export type Answer = { kind: "ready" } | { kind: "body"; body: Point[] | null } | { kind: "failed" };

const post = (answer: Answer) => postMessage(answer);

const ready = PoseLandmarker.createFromOptions(
  { wasmLoaderPath: loader, wasmBinaryPath: wasm },
  { baseOptions: { modelAssetPath: model, delegate: "CPU" }, runningMode: "VIDEO", numPoses: 1 },
);
ready.then(
  () => post({ kind: "ready" }),
  () => post({ kind: "failed" }),
);

onmessage = async ({ data: { image, ms } }: MessageEvent<Ask>) => {
  try {
    const body = (await ready).detectForVideo(image, ms).landmarks[0];
    post({ kind: "body", body: body ? body.map((p) => [p.x, p.y, p.visibility ?? 0] as const) : null });
  } catch {
    post({ kind: "failed" });
  } finally {
    image.close();
  }
};
