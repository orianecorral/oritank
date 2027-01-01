/** The pose model in its own thread (see pose.worker.ts). */
import type { Answer, Ask } from "./pose.worker";
import type { Point } from "./types";

export type Pose = {
  /** The body in `image`, at `ms` in the video. Each call needs a later `ms` than the one before. */
  find: (image: ImageBitmap, ms: number) => Promise<Point[] | null>;
  close: () => void;
};

type Waiting = { ok: (body: Point[] | null) => void; no: (error: Error) => void };

export function loadPose(): Promise<Pose> {
  const worker = new Worker(new URL("./pose.worker.ts", import.meta.url), { type: "module" });
  return new Promise((loaded, refused) => {
    // Answers come in the order of the questions.
    const waiting: Waiting[] = [];
    let broken: Error | null = null;
    const fail = () => {
      broken = new Error("pose model failed");
      worker.terminate();
      refused(broken);
      for (const { no } of waiting.splice(0)) no(broken);
    };
    worker.onerror = fail;
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      if (data.kind === "failed") fail();
      else if (data.kind === "body") waiting.shift()?.ok(data.body);
      else {
        loaded({
          find: (image, ms) =>
            new Promise((ok, no) => {
              if (broken) return no(broken);
              waiting.push({ ok, no });
              worker.postMessage({ image, ms } satisfies Ask, [image]);
            }),
          close: () => worker.terminate(),
        });
      }
    };
  });
}
