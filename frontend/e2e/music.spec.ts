import { expect, test } from "@playwright/test";

// Full-stack, with a stand-in for Spotify: signing in there needs a real person. The build under test
// must have a VITE_SPOTIFY_CLIENT_ID (any value).
test.skip(!process.env.E2E_EMAIL || !process.env.VITE_SPOTIFY_CLIENT_ID, "needs a running backend, E2E_EMAIL / E2E_PASSWORD and a build with VITE_SPOTIFY_CLIENT_ID");

test("connects Spotify from Gym Mode and drives it, with and without a network", async ({ page, context }) => {
  const player = { playing: true, title: "Song A" };
  await page.route("https://accounts.spotify.com/authorize?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const back = `${query.get("redirect_uri")}?code=c1&state=${query.get("state")}`;
    return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(back)})</script>` });
  });
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
  await context.route("https://accounts.spotify.com/api/token", (route) =>
    route.fulfill({ headers: cors, json: { access_token: "t", refresh_token: "r", expires_in: 3600 } }),
  );
  await context.route("https://api.spotify.com/v1/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") return route.fulfill({ headers: cors });
    if (path.endsWith("/playlists")) return route.fulfill({ headers: cors, json: { items: [{ uri: "spotify:playlist:1", name: "Jour lourd" }] } });
    if (path.endsWith("/pause")) player.playing = false;
    if (path.endsWith("/play")) Object.assign(player, { playing: true, title: "Song C" });
    if (path.endsWith("/next")) player.title = "Song B";
    if (request.method() !== "GET") return route.fulfill({ headers: cors, status: 204 });
    return route.fulfill({
      headers: cors,
      json: { is_playing: player.playing, progress_ms: 0, item: { name: player.title, duration_ms: 200_000, artists: [{ name: "Band" }] }, device: { name: "Phone" } },
    });
  });

  await page.goto("/login");
  await page.getByLabel("E-mail").fill(process.env.E2E_EMAIL!);
  await page.getByLabel("Mot de passe", { exact: true }).fill(process.env.E2E_PASSWORD!);
  await page.getByRole("button", { name: "Se connecter" }).tap();
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: "Aujourd'hui", exact: true }).tap();
  await page.getByRole("button", { name: "Séance libre" }).tap();
  await page.getByRole("searchbox").fill("squat");
  await page.getByRole("list", { name: "Résultats" }).getByRole("button", { name: /^Squat/ }).first().tap();
  await page.getByRole("link", { name: "Mode salle" }).tap();

  await page.getByRole("button", { name: "Ta musique" }).tap();
  await page.getByRole("button", { name: "Connecter Spotify" }).tap();
  // Back on the same set, connected.
  const strip = page.getByRole("region", { name: "Ta musique" });
  await expect(strip.getByText("Song A")).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/gym$/);
  await expect(page.getByRole("button", { name: "Série faite" })).toBeInViewport({ ratio: 1 });

  await strip.getByRole("button", { name: "Titre suivant" }).tap();
  await expect(strip.getByText("Song B")).toBeVisible();
  await strip.getByRole("button", { name: "Pause" }).tap();
  await expect(strip.getByRole("button", { name: "Lecture" })).toBeVisible();
  await strip.getByText("Song B").tap();
  await page.getByRole("button", { name: "Lancer Jour lourd" }).tap();
  await expect(page.getByRole("dialog").getByText("Song C")).toBeVisible();
  await page.getByRole("button", { name: "Fermer" }).tap();

  await context.setOffline(true);
  await expect(strip.getByText("Sans réseau")).toBeVisible();
  await page.getByRole("button", { name: "Une rep de plus" }).tap();
  await page.getByRole("button", { name: "Série faite" }).tap();
  await expect(page.getByRole("timer")).toBeVisible();
  await context.setOffline(false);
  await expect(strip.getByText("Song C")).toBeVisible();
});
