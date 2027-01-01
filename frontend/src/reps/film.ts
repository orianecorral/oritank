/** Reading a set's video on the phone: find the body, measure the reps, keep small images. */
import { follow, type Reader } from "./follow";
import { type Frame, measure, moments } from "./measure";
import { playThrough } from "./play";
import { loadPose } from "./pose";
import { JOINTS, type Movement, type Point, type Rep, type RepImage, FOLD } from "./types";

const PER_SECOND = 15;
/** Wide enough for the model, which shrinks its input further. */
const MODEL_WIDTH = 360;
const IMAGE_HEIGHT = 560;
const FEET_SIZE = 320;
/** A set is a minute at most; three leave room for the setup. */
export const MAX_FILM_S = 180;
/** How long to wait for a moved video to show its new image. */
const PAINT_MS = 250;

export type FilmProblem = "unreadable" | "long" | "nobody" | "no_reps" | "engine";
export class FilmError extends Error {
  readonly problem: FilmProblem;
  constructor(problem: FilmProblem) {
    super(problem);
    this.problem = problem;
  }
}

export type FilmResult = { reps: Rep[]; images: Omit<RepImage, "id" | "review_id">[] };
type Options = { onProgress: (share: number) => void; signal: AbortSignal };

/** `signal` aborted: the promise rejects with an AbortError. */
export async function readFilm(file: Blob, movement: Movement, { onProgress, signal }: Options): Promise<FilmResult> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  try {
    await open(video, url);
    if (video.duration > MAX_FILM_S) throw new FilmError("long");
    const aspect = video.videoHeight / video.videoWidth;
    const end = video.duration - 0.05;
    let read = 0;
    const onFrame = () => onProgress(Math.min(1, ++read / (end * PER_SECOND)) * 0.85);
    // A second model needs processor cores to spare.
    const frames = await follow(end, () => openReader(url, onFrame, signal), navigator.hardwareConcurrency >= 4);
    if (frames.filter((f) => f.body).length < PER_SECOND) throw new FilmError("nobody");
    const measured = measure(frames, movement, aspect);
    if (measured.length === 0) throw new FilmError("no_reps");

    const shots = measured.flatMap(({ span }, rep) => [
      ...moments(span).map((t, step) => ({ rep, step, t })),
      ...(span.fold === null ? [] : [{ rep, step: FOLD, t: span.fold }]),
    ]);
    const bodies = shots.map((s) => nearest(frames, s.t));
    const box = frameAround(bodies, aspect);
    const withFeet = movement === "pull" || movement === "muscle_up";
    const images: FilmResult["images"] = [];
    for (const [i, { rep, step, t }] of shots.entries()) {
      signal.throwIfAborted();
      await show(video, t);
      const body = bodies[i]!;
      images.push({
        rep,
        step,
        ...(await shoot(video, box, IMAGE_HEIGHT)),
        feet: withFeet ? await shootFeet(video, body, aspect) : null,
        joints: JOINTS.map((j) => {
          const [x, y, sure] = body[j]!;
          return [(x - box.x) / box.w, (y - box.y) / box.h, sure] as const;
        }),
      });
      onProgress(0.85 + ((i + 1) / shots.length) * 0.15);
    }
    return { reps: measured.map((m) => m.rep), images };
  } finally {
    release(video);
    URL.revokeObjectURL(url);
  }
}

/** Its own video and its own model, so two can work at the same time. */
async function openReader(url: string, onFrame: () => void, signal: AbortSignal): Promise<Reader> {
  const pose = await loadPose().catch(() => {
    throw new FilmError("engine");
  });
  const video = document.createElement("video");
  const close = () => {
    pose.close();
    release(video);
  };
  try {
    signal.throwIfAborted();
    await open(video, url);
  } catch (error) {
    close();
    throw error;
  }
  const small = canvas(MODEL_WIDTH, Math.round((MODEL_WIDTH * video.videoHeight) / video.videoWidth));
  const step = 1 / PER_SECOND;
  let latest = -1;
  return {
    close,
    async read(from, to) {
      const frames: Frame[] = [];
      const take = async (t: number) => {
        small.getContext("2d")!.drawImage(video, 0, 0, small.width, small.height);
        const ms = Math.max(latest + 1, Math.round(t * 1000) + 1);
        latest = ms;
        frames.push({ t, body: await pose.find(await createImageBitmap(small), ms) });
        onFrame();
      };
      let t = await playThrough(video, { from, to, step, take, signal });
      // What would not play is read one image at a time.
      for (; t < to; t += step) {
        signal.throwIfAborted();
        await show(video, t);
        await take(t);
      }
      return frames;
    },
  };
}

function release(video: HTMLVideoElement) {
  video.removeAttribute("src");
  video.load();
}

function open(video: HTMLVideoElement, url: string): Promise<void> {
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  return new Promise((ok, no) => {
    video.onloadeddata = () => (Number.isFinite(video.duration) && video.videoWidth > 0 ? ok() : no(new FilmError("unreadable")));
    video.onerror = () => no(new FilmError("unreadable"));
    video.src = url;
  });
}

/** Move the video to `t` and wait until that image is the one drawn: "seeked" can come too early. */
function show(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((ok, no) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timer);
      ok();
    };
    video.onerror = () => no(new FilmError("unreadable"));
    video.onseeked = () => {
      timer = setTimeout(done, PAINT_MS);
    };
    if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(done);
    video.currentTime = t + 0.002;
  });
}

function nearest(frames: readonly Frame[], t: number): Point[] {
  let best: Frame | null = null;
  for (const f of frames) if (f.body && (!best || Math.abs(f.t - t) < Math.abs(best.t - t))) best = f;
  return best!.body!;
}

type Box = { x: number; y: number; w: number; h: number };

/** One frame for the whole set, so depth and height compare from one image to the next. */
function frameAround(bodies: readonly Point[][], aspect: number): Box {
  const points = bodies.flat().filter((p) => p[2] >= 0.3);
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  const margin = 0.05;
  const tall = Math.max(...ys) - Math.min(...ys);
  // The top of the head has no point of its own.
  const [top, bottom] = [clamp(Math.min(...ys) - tall * 0.14), clamp(Math.max(...ys) + tall * 0.05)];
  const h = bottom - top;
  // Never narrower than a phone held upright: thin slices are hard to read.
  const w = Math.min(1, Math.max(Math.max(...xs) - Math.min(...xs) + 2 * margin, h * aspect * 0.5));
  const centre = (Math.max(...xs) + Math.min(...xs)) / 2;
  return { x: Math.min(1 - w, Math.max(0, centre - w / 2)), y: top, w, h };
}

async function shoot(video: HTMLVideoElement, box: Box, height: number) {
  const [vw, vh] = [video.videoWidth, video.videoHeight];
  const h = Math.min(height, Math.round(box.h * vh));
  const c = canvas(Math.round((h * box.w * vw) / (box.h * vh)), h);
  c.getContext("2d")!.drawImage(video, box.x * vw, box.y * vh, box.w * vw, box.h * vh, 0, 0, c.width, c.height);
  return { image: await jpeg(c), width: c.width, height: c.height };
}

/**
 * The feet close up, from the original image; null when they are out of sight. The knees stay in
 * view: the model loses fast feet by half a shin, and the shin is what the foot is judged against.
 */
async function shootFeet(video: HTMLVideoElement, body: Point[], aspect: number): Promise<Blob | null> {
  const feet = [25, 26, 27, 28, 31, 32].map((i) => body[i]!).filter((p) => p[2] >= 0.3 && p[1] < 1);
  if (!feet.some((p) => p === body[27] || p === body[28])) return null;
  const middle = (axis: 0 | 1) => (Math.min(...feet.map((p) => p[axis])) + Math.max(...feet.map((p) => p[axis]))) / 2;
  const extent = (axis: 0 | 1) => Math.max(...feet.map((p) => p[axis])) - Math.min(...feet.map((p) => p[axis]));
  const spread = Math.max(extent(0), extent(1) * aspect);
  const torso = Math.hypot(body[11]![0] - body[23]![0], (body[11]![1] - body[23]![1]) * aspect);
  const w = Math.min(1, aspect, Math.max(torso * 1.2, spread * 1.35));
  const h = w / aspect;
  const at = (centre: number, size: number) => Math.min(1 - size, Math.max(0, centre - size / 2));
  return (await shoot(video, { x: at(middle(0), w), y: at(middle(1), h), w, h }, FEET_SIZE)).image;
}

function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

const jpeg = (c: HTMLCanvasElement) =>
  new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no image"))), "image/jpeg", 0.78));
