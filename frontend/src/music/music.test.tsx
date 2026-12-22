import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetAccount } from "../auth/useMe";
import { CATALOG, SQUAT } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend, server } from "../test/server";
import { addBlock, startWorkout } from "../workouts/repo";
import { command, nowPlaying, resetQuiet } from "./player";
import { MUSIC_KEY, MUSIC_PENDING_KEY, accessToken, linkState, signInUrl } from "./session";
import { nextLook } from "./useMusic";

const HOUR = 3_600_000;

/** A Spotify account the test plays with. */
const spotify = {
  token: "good",
  playing: true,
  title: "Song A",
  awake: true,
  devices: [] as { id: string; type: string; is_restricted: boolean }[],
  refusal: null as (() => Response) | null,
  tokenAnswer: null as (() => Response) | null,
  sent: [] as string[],
  tokenRequests: [] as URLSearchParams[],
};

beforeEach(async () => {
  vi.stubEnv("VITE_SPOTIFY_CLIENT_ID", "client-1");
  resetQuiet();
  Object.assign(spotify, { token: "good", playing: true, title: "Song A", awake: true, devices: [], refusal: null, tokenAnswer: null, sent: [], tokenRequests: [] });
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
  server.use(
    http.post("https://accounts.spotify.com/api/token", async ({ request }) => {
      spotify.tokenRequests.push(new URLSearchParams(await request.text()));
      return spotify.tokenAnswer?.() ?? HttpResponse.json({ access_token: spotify.token, refresh_token: "r2", expires_in: 3600 });
    }),
    http.all("https://api.spotify.com/v1/*", async ({ request }) => {
      const url = new URL(request.url);
      const path = url.pathname.replace("/v1/me", "");
      if (request.headers.get("Authorization") !== `Bearer ${spotify.token}`) return new HttpResponse(null, { status: 401 });
      if (request.method !== "GET") spotify.sent.push(`${request.method} ${path}${url.search} ${await request.text()}`.trim());
      if (spotify.refusal) return spotify.refusal();
      if (path === "/playlists") return HttpResponse.json({ items: [{ uri: "spotify:playlist:1", name: "Heavy day" }, null] });
      if (path === "/player/devices") return HttpResponse.json({ devices: spotify.devices });
      if (request.method === "GET") {
        if (!spotify.awake) return new HttpResponse(null, { status: 204 });
        return HttpResponse.json({
          is_playing: spotify.playing,
          progress_ms: 1000,
          item: { name: spotify.title, duration_ms: 200_000, artists: [{ name: "Band" }, { name: "Guest" }], external_urls: { spotify: "https://open.spotify.com/track/1" } },
          device: { name: "Phone" },
        });
      }
      if (!spotify.awake && !url.searchParams.has("device_id")) {
        return HttpResponse.json({ error: { status: 404, reason: "NO_ACTIVE_DEVICE" } }, { status: 404 });
      }
      spotify.awake = true;
      if (path === "/player/pause") spotify.playing = false;
      if (path === "/player/play") spotify.playing = true;
      if (path === "/player/next") spotify.title = "Song B";
      return new HttpResponse("not json", { status: 200 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const link = (access = "good", expiresAt = Date.now() + HOUR) => localDb.meta.put({ key: MUSIC_KEY, value: { access, refresh: "r1", expiresAt } });
const stored = async () => (await localDb.meta.get(MUSIC_KEY))?.value;

async function gym() {
  const workout = await startWorkout(localDb, new Date());
  await addBlock(localDb, workout.id, SQUAT.id, new Date());
  renderApp(`/workout/${workout.id}/gym`);
  await screen.findByRole("button", { name: "Série faite" });
  return userEvent.setup();
}

describe("music in Gym Mode", () => {
  it("shows the title and drives Spotify from the set", async () => {
    await link();
    const user = await gym();
    const strip = await screen.findByRole("region", { name: "Ta musique" });
    expect(await within(strip).findByText("Song A")).toBeInTheDocument();
    expect(within(strip).getByText("Band, Guest")).toBeInTheDocument();
    await user.click(within(strip).getByRole("button", { name: "Pause" }));
    expect(await within(strip).findByRole("button", { name: "Lecture" })).toBeInTheDocument();
    await user.click(within(strip).getByRole("button", { name: "Titre suivant" }));
    expect(await within(strip).findByText("Song B")).toBeInTheDocument();
    expect(spotify.sent).toEqual(["PUT /player/pause", "POST /player/next"]);
  });

  it("starts a playlist", async () => {
    await link();
    const user = await gym();
    await user.click(await screen.findByText("Song A"));
    await user.click(await screen.findByRole("button", { name: "Lancer Heavy day" }));
    await waitFor(() => expect(spotify.sent).toEqual(['PUT /player/play {"context_uri":"spotify:playlist:1"}']));
    expect(screen.getByRole("link", { name: "Ouvrir Spotify" })).toHaveAttribute("href", "https://open.spotify.com/track/1");
  });

  it("says what to do when Spotify is asleep, and never stops the set", async () => {
    await link();
    spotify.awake = false;
    const user = await gym();
    const strip = await screen.findByRole("region", { name: "Ta musique" });
    await within(strip).findByText("Rien en lecture");
    await user.click(within(strip).getByRole("button", { name: "Lecture" }));
    expect(await within(strip).findByText("Ouvre d'abord Spotify")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Série faite" })).toBeEnabled();
  });

  it("sends nothing without a network", async () => {
    await link();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await gym();
    const strip = await screen.findByRole("region", { name: "Ta musique" });
    expect(within(strip).getByText("Sans réseau")).toBeInTheDocument();
    expect(within(strip).getByRole("button", { name: "Lecture" })).toBeDisabled();
    await expect(command(localDb, { do: "pause" })).rejects.toMatchObject({ problem: "offline" });
    expect(spotify.sent).toEqual([]);
  });

  it("offers the connection, and asks again once it is over", async () => {
    const user = await gym();
    await user.click(await screen.findByRole("button", { name: "Ta musique" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Spotify Premium");
    expect(screen.getByRole("button", { name: "Connecter Spotify" })).toBeInTheDocument();
  });

  it("shows a dead link as one to renew", async () => {
    await link("old", 0);
    spotify.tokenAnswer = () => HttpResponse.json({ error: "invalid_grant" }, { status: 400 });
    await gym();
    expect(await screen.findByRole("button", { name: "Reconnecter Spotify" })).toBeInTheDocument();
    expect(await stored()).toEqual({ expired: true });
  });

  it.each([
    ["a guest", () => (backend.me = { guest_expires_at: new Date(Date.now() + HOUR).toISOString() })],
    ["a build without Spotify", () => vi.stubEnv("VITE_SPOTIFY_CLIENT_ID", "")],
  ])("is absent for %s", async (_, setUp) => {
    setUp();
    await gym();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button", { name: "Ta musique" })).not.toBeInTheDocument();
  });
});

describe("the link to Spotify", () => {
  const back = async (query: (state: string) => string) => {
    const url = new URL(await signInUrl(localDb, "/settings"));
    renderApp(`/spotify?${query(url.searchParams.get("state")!)}`);
    return url;
  };

  it("signs in with PKCE, then is cut from Settings", async () => {
    const url = await back((state) => `code=signin-1&state=${state}`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: "client-1", code_challenge_method: "S256", redirect_uri: `${window.location.origin}/spotify` });
    expect(await screen.findByText("Spotify est connecté sur ce téléphone.")).toBeInTheDocument();
    const [request] = spotify.tokenRequests;
    expect(spotify.tokenRequests).toHaveLength(1);
    expect(request!.get("code")).toBe("signin-1");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(request!.get("code_verifier")!));
    expect(atob(url.searchParams.get("code_challenge")!.replace(/-/g, "+").replace(/_/g, "/"))).toBe(String.fromCharCode(...new Uint8Array(digest)));
    expect(await localDb.meta.get(MUSIC_PENDING_KEY)).toBeUndefined();

    await userEvent.click(screen.getByRole("button", { name: "Déconnecter Spotify" }));
    expect(await screen.findByText("Spotify n'est pas connecté.")).toBeInTheDocument();
    expect(await stored()).toBeUndefined();
  });

  it("ignores a code this phone did not ask for", async () => {
    await back(() => "code=planted&state=other");
    expect(await screen.findByRole("alert")).toHaveTextContent("n'a pas marché");
    expect(spotify.tokenRequests).toHaveLength(0);
  });

  it("takes no for an answer", async () => {
    await back((state) => `error=access_denied&state=${state}`);
    expect(await screen.findByRole("alert")).toHaveTextContent("rien n'a été connecté");
    expect(await linkState(localDb)).toBe("off");
  });

  it("renews once for everybody and keeps the new refresh token", async () => {
    await link("old", 0);
    expect(await Promise.all([accessToken(localDb), accessToken(localDb)])).toEqual(["good", "good"]);
    expect(spotify.tokenRequests).toHaveLength(1);
    expect(await stored()).toMatchObject({ access: "good", refresh: "r2" });
  });

  it("renews a token turned down early, and gives up if the new one is too", async () => {
    await link("revoked");
    expect((await nowPlaying(localDb))?.title).toBe("Song A");
    await link("revoked");
    spotify.tokenAnswer = () => HttpResponse.json({ access_token: "bad", expires_in: 3600 });
    await expect(nowPlaying(localDb)).rejects.toMatchObject({ problem: "expired" });
    expect(await linkState(localDb)).toBe("expired");
  });

  it("does not come back after a sign-out during a renewal", async () => {
    await link("old", 0);
    let answer = () => {};
    const asked = new Promise<void>((resolve) => {
      server.use(
        http.post("https://accounts.spotify.com/api/token", async () => {
          resolve();
          await new Promise<void>((r) => (answer = r));
          return HttpResponse.json({ access_token: "good", refresh_token: "r2", expires_in: 3600 });
        }),
      );
    });
    const token = accessToken(localDb);
    await asked;
    await forgetAccount(localDb);
    answer();
    await token;
    expect(await stored()).toBeUndefined();
  });

  it("keeps the link when only the network fails", async () => {
    await link("old", 0);
    spotify.tokenAnswer = () => HttpResponse.error();
    await expect(accessToken(localDb)).rejects.toMatchObject({ problem: "offline" });
    expect(await linkState(localDb)).toBe("on");
  });
});

describe("what Spotify refuses", () => {
  beforeEach(() => link());
  const phone = { id: "p1", type: "Smartphone", is_restricted: false };

  it("wakes the phone, but never another device", async () => {
    spotify.awake = false;
    spotify.devices = [{ id: "c1", type: "Computer", is_restricted: false }];
    await expect(command(localDb, { do: "play" })).rejects.toMatchObject({ problem: "noDevice" });
    spotify.devices.push(phone);
    await command(localDb, { do: "play" });
    expect(spotify.sent.at(-1)).toBe("PUT /player/play?device_id=p1");
  });

  it.each([
    ["premium", () => HttpResponse.json({ error: { status: 403, reason: "PREMIUM_REQUIRED" } }, { status: 403 })],
    ["notAllowed", () => new HttpResponse("User not registered in the Developer Dashboard", { status: 403 })],
    ["failed", () => new HttpResponse(null, { status: 502 })],
  ])("tells %s apart", async (problem, refusal) => {
    spotify.refusal = refusal;
    await expect(command(localDb, { do: "next" })).rejects.toMatchObject({ problem });
  });

  it("keeps quiet for as long as Spotify asks", async () => {
    spotify.refusal = () => new HttpResponse(null, { status: 429, headers: { "Retry-After": "60" } });
    await expect(command(localDb, { do: "next" })).rejects.toMatchObject({ problem: "busy" });
    spotify.refusal = null;
    await expect(command(localDb, { do: "next" })).rejects.toMatchObject({ problem: "busy" });
    expect(spotify.sent).toHaveLength(1);
  });

  it("looks again at the end of the title, not all the time", () => {
    const now = { title: "", by: "", url: null, playing: true, leftMs: 5_000, device: null };
    expect(nextLook(now, false)).toBe(5_800);
    expect(nextLook({ ...now, leftMs: 0 }, false)).toBe(1_500);
    expect(nextLook({ ...now, leftMs: 200_000 }, false)).toBe(20_000);
    expect(nextLook({ ...now, playing: false }, false)).toBe(30_000);
    expect(nextLook(now, true)).toBe(30_000);
  });
});
