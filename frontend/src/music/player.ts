import type { LocalDb } from "../db/local";
import { MusicError, accessToken, markExpired, problemOf } from "./session";

/** Remote control of the Spotify app the Athlete already has: no sound comes from oritank. */
const API = "https://api.spotify.com/v1";
const TIMEOUT_MS = 8_000;
const FALLBACK_WAIT_S = 30;

export type Playing = {
  title: string;
  by: string;
  url: string | null;
  playing: boolean;
  /** Until the end of the title, when it was read. */
  leftMs: number;
  device: string | null;
};
export type Playlist = { uri: string; name: string };

type Item = {
  name: string;
  duration_ms: number;
  external_urls?: { spotify?: string };
  artists?: { name: string }[];
  show?: { name: string };
};
type Player = { is_playing: boolean; progress_ms: number | null; item: Item | null; device?: { name?: string } };
type Device = { id: string | null; type: string; is_restricted: boolean };
type Refusal = { error?: { reason?: string } } | null;

/** Spotify asked for a pause: until then nothing is sent. */
let quietUntil = 0;
export const resetQuiet = () => void (quietUntil = 0);

async function call(db: LocalDb, method: "GET" | "PUT" | "POST", path: string, body?: unknown, refused?: string): Promise<unknown> {
  if (!navigator.onLine) throw new MusicError("offline");
  if (Date.now() < quietUntil) throw new MusicError("busy");
  const token = await accessToken(db, refused);
  let response: Response;
  let text: string;
  try {
    response = await fetch(API + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await response.text();
  } catch {
    throw new MusicError("offline");
  }
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // Some answers are plain text; a command needs none.
  }
  if (response.ok) return json;
  if (response.status === 401) {
    if (refused === undefined) return call(db, method, path, body, token);
    await markExpired(db);
    throw new MusicError("expired");
  }
  if (response.status === 429) {
    quietUntil = Date.now() + (Number(response.headers.get("Retry-After")) || FALLBACK_WAIT_S) * 1000;
    throw new MusicError("busy");
  }
  if (response.status === 404) throw new MusicError("noDevice");
  if ((json as Refusal)?.error?.reason === "PREMIUM_REQUIRED") throw new MusicError("premium");
  // Not among the people the app's owner listed at Spotify.
  if (response.status === 403 && /not (be )?registered/i.test(text)) throw new MusicError("notAllowed");
  throw new MusicError("failed");
}

/** What is playing anywhere on the Athlete's account; null when nothing is. */
export async function nowPlaying(db: LocalDb): Promise<Playing | null> {
  const player = (await call(db, "GET", "/me/player?additional_types=track,episode")) as Player | null;
  if (!player?.item) return null;
  const { item } = player;
  return {
    title: item.name,
    by: item.artists?.map((a) => a.name).join(", ") || item.show?.name || "",
    url: item.external_urls?.spotify ?? null,
    playing: player.is_playing,
    leftMs: Math.max(0, item.duration_ms - (player.progress_ms ?? 0)),
    device: player.device?.name ?? null,
  };
}

export type Command = { do: "pause" } | { do: "next" } | { do: "previous" } | { do: "play"; uri?: string };

export async function command(db: LocalDb, c: Command): Promise<void> {
  if (c.do === "pause") return void (await call(db, "PUT", "/me/player/pause"));
  if (c.do !== "play") return void (await call(db, "POST", `/me/player/${c.do}`));
  const body = c.uri ? { context_uri: c.uri } : undefined;
  try {
    await call(db, "PUT", "/me/player/play", body);
  } catch (error) {
    if (problemOf(error) !== "noDevice") throw error;
    // Spotify is asleep. Wake the phone, never a computer or a speaker left at home.
    const { devices } = (await call(db, "GET", "/me/player/devices")) as { devices: Device[] };
    const phones = devices.filter((d) => d.type.toLowerCase() === "smartphone" && d.id && !d.is_restricted);
    if (phones.length !== 1) throw error;
    await call(db, "PUT", `/me/player/play?device_id=${encodeURIComponent(phones[0]!.id!)}`, body);
  }
}

/** Twenty at most, as Spotify asks; the rest is in its own app. */
export async function playlists(db: LocalDb): Promise<Playlist[]> {
  const page = (await call(db, "GET", "/me/playlists?limit=20")) as { items: (Playlist | null)[] };
  return page.items.filter((p): p is Playlist => Boolean(p?.uri)).map(({ uri, name }) => ({ uri, name }));
}
