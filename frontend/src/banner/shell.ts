/**
 * The wire to the Android app (`android/`), which opens oritank in Chrome and shows the running
 * Workout as a banner. Only that app speaks first: it hands this page a port. In a plain browser
 * nobody does, and nothing here ever runs.
 */

/** The app's latest version; an older one is offered the new file. Same number as in `android/app/build.gradle`. */
export const SHELL_VERSION = 1;
export const SHELL_FILE = "https://github.com/orianecorral/oritank/releases/latest/download/oritank.apk";

/** What was tapped on the banner, in order. `n` only grows. */
export type BannerEvent = {
  n: number;
  kind: "done" | "resize" | "skip";
  /** When it was tapped. */
  at: number;
  /** The set done, and the numbers the banner showed for it. */
  id?: string;
  fill?: { load_kg: number | null; reps: number | null; duration_s: number | null };
  /** The rest from then on; null when there is none. */
  rest?: unknown;
};

type FromShell = { app: "oritank"; type: "hello" | "events"; version: number; events: BannerEvent[] };
export type ToShell = { type: "plan"; plan: unknown; acked: number } | { type: "visible"; visible: boolean };

let port: MessagePort | null = null;
let version: number | null = null;
let waiting: BannerEvent[] = [];
const changed = new Set<() => void>();
const arrived = new Set<(events: BannerEvent[]) => void>();

function read(data: unknown): FromShell | null {
  try {
    const message = JSON.parse(String(data)) as Partial<FromShell>;
    return message.app === "oritank" && typeof message.version === "number" && Array.isArray(message.events) ? (message as FromShell) : null;
  } catch {
    return null;
  }
}

function receive(message: FromShell): void {
  waiting = message.events;
  arrived.forEach((f) => f(waiting));
}

const sendVisible = () => send({ type: "visible", visible: document.visibilityState === "visible" });

declare global {
  interface Window {
    /** The message that brought the app's port, caught by the script in `index.html`. */
    shellHandover?: MessageEvent;
  }
}

/** Take the port the app handed over, or hands over later (after it was restarted). */
export function listenToShell(): () => void {
  const take = () => {
    const event = window.shellHandover;
    const given = event?.ports[0];
    // A web page can post here too, but never from such an origin. Chrome gives it only to the app
    // named in `.well-known/assetlinks.json`, and does not always write its name after the host.
    if (!given || given === port || !event.origin.startsWith("android-app://")) return;
    port?.close();
    port = given;
    port.onmessage = (e) => {
      const message = read(e.data);
      if (!message) return;
      const known = version;
      version = message.version;
      if (known !== version) changed.forEach((f) => f());
      if (message.type === "hello") sendVisible();
      receive(message);
    };
  };
  take();
  window.addEventListener("shell-handover", take);
  document.addEventListener("visibilitychange", sendVisible);
  return () => {
    window.removeEventListener("shell-handover", take);
    document.removeEventListener("visibilitychange", sendVisible);
    port?.close();
    port = null;
    version = null;
    waiting = [];
  };
}

/** The version of the app this page is open in; null in a browser. */
export const shellVersion = (): number | null => version;

export function onShellChange(f: () => void): () => void {
  changed.add(f);
  return () => void changed.delete(f);
}

/** Every tap not written down yet, now and each time one comes. */
export function onBannerEvents(f: (events: BannerEvent[]) => void): () => void {
  arrived.add(f);
  if (waiting.length > 0) f(waiting);
  return () => void arrived.delete(f);
}

export function send(message: ToShell): void {
  port?.postMessage(JSON.stringify(message));
}
