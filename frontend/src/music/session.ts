import type { LocalDb } from "../db/local";

/**
 * The link to the Athlete's Spotify account: sign-in with PKCE, so no secret and no server of ours.
 * The tokens live on this phone only (Dexie `meta`, never synced) and go when the Account is forgotten.
 */
export const MUSIC_KEY = "spotify:session";
export const MUSIC_PENDING_KEY = "spotify:pending";
/** The page Spotify sends the browser back to; registered in the Spotify dashboard. */
export const MUSIC_CALLBACK = "/spotify";

const ACCOUNTS = "https://accounts.spotify.com";
const SCOPES = "user-read-playback-state user-modify-playback-state playlist-read-private";
/** Renewed this long before its end. */
const MARGIN_MS = 60_000;
const TIMEOUT_MS = 10_000;

export type MusicProblem = "offline" | "expired" | "noDevice" | "premium" | "notAllowed" | "busy" | "failed";

export class MusicError extends Error {
  readonly problem: MusicProblem;
  constructor(problem: MusicProblem) {
    super(problem);
    this.problem = problem;
  }
}

export const problemOf = (error: unknown): MusicProblem => (error instanceof MusicError ? error.problem : "failed");

type Tokens = { access: string; refresh: string; expiresAt: number };
/** `expired`: Spotify wants the Athlete to sign in again (every six months, or once revoked). */
type Session = Tokens | { expired: true };
type Pending = { verifier: string; state: string; returnTo: string };

/** Public by design: it is in the address of the sign-in page. Empty: no music in this build. */
export const clientId = (): string => import.meta.env.VITE_SPOTIFY_CLIENT_ID ?? "";

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(48)));
const redirectUri = () => window.location.origin + MUSIC_CALLBACK;

/** Where to send the browser for the Athlete's agreement; what to remember until it is back is kept. */
export async function signInUrl(db: LocalDb, returnTo: string): Promise<string> {
  const pending: Pending = { verifier: random(), state: random(), returnTo };
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pending.verifier));
  await db.meta.put({ key: MUSIC_PENDING_KEY, value: pending });
  const query = new URLSearchParams({
    client_id: clientId(),
    response_type: "code",
    redirect_uri: redirectUri(),
    state: pending.state,
    scope: SCOPES,
    code_challenge_method: "S256",
    code_challenge: base64url(new Uint8Array(digest)),
  });
  return `${ACCOUNTS}/authorize?${query}`;
}

export type SignInResult = { ok: boolean; returnTo: string; problem?: MusicProblem | "refused" };

/** Back from Spotify: trade the code for tokens. A code nobody here asked for is ignored. */
export async function finishSignIn(db: LocalDb, params: URLSearchParams): Promise<SignInResult> {
  const pending = await db.transaction("rw", db.meta, async () => {
    const row = await db.meta.get(MUSIC_PENDING_KEY);
    await db.meta.delete(MUSIC_PENDING_KEY);
    return row?.value as Pending | undefined;
  });
  const returnTo = pending?.returnTo ?? "/settings";
  if (!pending || params.get("state") !== pending.state) return { ok: false, returnTo, problem: "failed" };
  const code = params.get("code");
  if (!code) return { ok: false, returnTo, problem: params.get("error") === "access_denied" ? "refused" : "failed" };
  try {
    const tokens = await requestTokens({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
      code_verifier: pending.verifier,
    });
    if (!tokens.refresh) throw new MusicError("failed");
    await db.meta.put({ key: MUSIC_KEY, value: tokens });
    return { ok: true, returnTo };
  } catch (error) {
    return { ok: false, returnTo, problem: problemOf(error) };
  }
}

export async function forgetMusic(db: LocalDb): Promise<void> {
  await db.meta.bulkDelete([MUSIC_KEY, MUSIC_PENDING_KEY]);
}

const read = async (db: LocalDb) => (await db.meta.get(MUSIC_KEY))?.value as Session | undefined;

export type LinkState = "off" | "on" | "expired";
export async function linkState(db: LocalDb): Promise<LinkState> {
  const session = await read(db);
  if (!session) return "off";
  return "expired" in session ? "expired" : "on";
}

let renewing: Promise<string> | null = null;

/** A token that still works. `refused`: the one Spotify just turned down, so not that one again. */
export async function accessToken(db: LocalDb, refused?: string): Promise<string> {
  const session = await read(db);
  if (!session || "expired" in session) throw new MusicError("expired");
  if (stillGood(session, refused)) return session.access;
  // A refresh token may work only once: one renewal at a time, in this tab and across tabs.
  renewing ??= (async () => {
    try {
      return navigator.locks ? await navigator.locks.request(MUSIC_KEY, () => renew(db, refused)) : await renew(db, refused);
    } finally {
      renewing = null;
    }
  })();
  return renewing;
}

const stillGood = (s: Tokens, refused?: string) => s.access !== refused && s.expiresAt - MARGIN_MS > Date.now();

async function renew(db: LocalDb, refused?: string): Promise<string> {
  const session = await read(db);
  if (!session || "expired" in session) throw new MusicError("expired");
  if (stillGood(session, refused)) return session.access; // another tab did it
  try {
    const tokens = await requestTokens({ grant_type: "refresh_token", refresh_token: session.refresh });
    await replace(db, session, { ...tokens, refresh: tokens.refresh || session.refresh });
    return tokens.access;
  } catch (error) {
    if (problemOf(error) === "expired") await replace(db, session, { expired: true });
    throw error;
  }
}

/** Signed in again, or signed out, while the answer was on its way: leave that alone. */
async function replace(db: LocalDb, before: Tokens, after: Session): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    const now = await read(db);
    if (now && !("expired" in now) && now.refresh === before.refresh) await db.meta.put({ key: MUSIC_KEY, value: after });
  });
}

/** Spotify turned down a brand-new token: only a new sign-in helps. */
export async function markExpired(db: LocalDb): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    if (await read(db)) await db.meta.put({ key: MUSIC_KEY, value: { expired: true } });
  });
}

type TokenAnswer = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };

async function requestTokens(fields: Record<string, string>): Promise<Tokens> {
  let response: Response;
  try {
    response = await fetch(`${ACCOUNTS}/api/token`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...fields, client_id: clientId() }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new MusicError("offline");
  }
  const body = (await response.json().catch(() => null)) as TokenAnswer | null;
  if (body?.error === "invalid_grant") throw new MusicError("expired");
  if (!response.ok || !body?.access_token) throw new MusicError(response.status === 429 ? "busy" : "failed");
  return {
    access: body.access_token,
    refresh: body.refresh_token ?? "",
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
  };
}
