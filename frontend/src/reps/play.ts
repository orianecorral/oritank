/** Going through a video by playing it: much quicker than moving to each image in turn. */

/** Faster, browsers start to skip the images we need. */
const FASTEST = 3;
/** Images waiting to be looked at before the video has to wait too, and when it goes on. */
const FULL = 8;
const ROOM = 3;
/** No new image for this long: the video is not playing (page hidden, playback refused). */
const STALLED_MS = 2000;

type Options = {
  from: number;
  to: number;
  step: number;
  /** Looks at the image now shown, `t` seconds in. */
  take: (t: number) => Promise<void>;
  signal: AbortSignal;
};

/**
 * Calls `take` on an image about every `step` seconds, from `from` to `to`, and waits for the
 * last one. Resolves with the moment from which images are still to be read: `to` or later when it
 * got through, earlier when the video would not play.
 */
export async function playThrough(video: HTMLVideoElement, { from, to, step, take, signal }: Options): Promise<number> {
  if (!("requestVideoFrameCallback" in video)) return from;
  let next = from;
  const pending = new Set<Promise<void>>();
  let over = false;
  try {
    await new Promise<void>((ok, no) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stop = (settle: () => void) => {
        over = true;
        clearTimeout(timer);
        settle();
      };
      const watch = () => {
        clearTimeout(timer);
        if (!over) timer = setTimeout(() => stop(ok), STALLED_MS);
      };
      const play = () => void video.play().catch(() => !over && stop(ok));
      let waiting = false;
      const onImage = (_: number, { mediaTime: t }: { mediaTime: number }) => {
        if (over) return;
        if (signal.aborted) return stop(() => no(signal.reason as Error));
        // A little early is fine: waiting for the next image would be later still.
        if (t >= next - 0.01) {
          next = Math.max(next + step, t + step / 2);
          const taking: Promise<void> = take(t).then(
            () => {
              pending.delete(taking);
              if (waiting && !over && pending.size <= ROOM) {
                waiting = false;
                watch();
                play();
              }
            },
            (error: unknown) => stop(() => no(error as Error)),
          );
          pending.add(taking);
        }
        if (next >= to) return stop(ok);
        video.requestVideoFrameCallback(onImage);
        if (pending.size >= FULL && !waiting) {
          waiting = true;
          clearTimeout(timer);
          video.pause();
        } else if (!waiting) watch();
      };
      video.onended = () => {
        next = to;
        stop(ok);
      };
      video.currentTime = from;
      video.playbackRate = FASTEST;
      video.requestVideoFrameCallback(onImage);
      watch();
      play();
    });
    await Promise.all(pending);
  } finally {
    over = true;
    video.onended = null;
    video.pause();
  }
  return next;
}
