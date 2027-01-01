/**
 * The pose model: 33 body points per image, worked out on the phone. Loaded only when a video is
 * analysed (about 20 MB, then kept by the service worker for offline use, see vite.config.ts).
 *
 * The library and `pose_landmarker_lite.task` are from Google MediaPipe, under Apache-2.0.
 *
 * MediaPipe's library reports its use to Google. `noMetrics` in vite.config.ts takes that
 * address out of the build, so nothing about the Athlete's videos goes anywhere.
 */
import { PoseLandmarker } from "@mediapipe/tasks-vision";
import loader from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import wasm from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import model from "./pose_landmarker_lite.task?url";
import type { Point } from "./types";

export type Pose = {
  /** The body in `image`, at `ms` in the video. Each call needs a later `ms` than the one before. */
  find: (image: HTMLCanvasElement, ms: number) => Point[] | null;
  close: () => void;
};

export async function loadPose(): Promise<Pose> {
  const landmarker = await PoseLandmarker.createFromOptions(
    { wasmLoaderPath: loader, wasmBinaryPath: wasm },
    { baseOptions: { modelAssetPath: model, delegate: "CPU" }, runningMode: "VIDEO", numPoses: 1 },
  );
  return {
    find(image, ms) {
      const body = landmarker.detectForVideo(image, ms).landmarks[0];
      return body ? body.map((p) => [p.x, p.y, p.visibility ?? 0] as const) : null;
    },
    close: () => landmarker.close(),
  };
}
