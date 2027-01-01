import { expect, test } from "@playwright/test";

// Full-stack, with a real video of a set named in REPS_FILM and its lift in REPS_LIFT (as
// typed in the search). No video is kept in the repository.
const film = process.env.REPS_FILM;
const lift = process.env.REPS_LIFT ?? "squat";
// Phones record H.264, which Playwright's own Chromium cannot read.
test.use({ channel: "chrome" });
test.skip(!process.env.E2E_EMAIL || !film, "needs a running backend and a video");

test("analyses a set's video on the phone, then again with the network off", async ({ page, context }) => {
  test.setTimeout(240_000);
  const shot = async (name: string) => {
    if (!process.env.SHOTS) return;
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  };
  const elsewhere: string[] = [];
  page.on("request", (r) => {
    // The catalog shows images from Wikimedia and wger.
    if (r.resourceType() !== "image" && !/^(http:\/\/127\.0\.0\.1:4173|blob:|data:)/.test(r.url())) elsewhere.push(r.url());
  });
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByRole("button", { name: "Essayer sans compte" }).tap();
  await page.getByRole("button", { name: "Non merci" }).tap();

  await page.getByRole("button", { name: "Séance libre" }).tap();
  await page.getByRole("searchbox").fill(lift);
  await page.getByRole("list", { name: "Résultats" }).getByRole("button").first().tap();
  await page.getByLabel("Reps série 1").fill("2");
  await page.getByLabel("Série 1 faite").tap();
  await page.getByRole("button", { name: "Terminer la séance" }).first().tap();
  const card = page.getByRole("region", { name: "Qualité des reps" });
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByRole("link", { name: /série 1, .*× 2/ })).toBeVisible();
  await shot("reps-card");
  await card.getByRole("link").first().tap();
  await shot("reps-empty");

  const analyse = async () => {
    await page.getByLabel("Vidéo de la série").setInputFiles(film!);
    await expect(page.getByRole("progressbar")).toBeVisible();
    await expect(page.getByText(/^Série 1 · .*× 2/)).toBeVisible();
    await shot("reps-working");
    await expect(page.getByRole("progressbar")).toBeHidden({ timeout: 180_000 });
    await expect(page.getByRole("button", { name: "Agrandir la rep 1" })).toBeVisible();
  };
  await analyse();
  await shot("reps-first");
  const feet = page.getByRole("button", { name: "Pieds" });
  if (await feet.isVisible()) {
    await feet.tap();
    await page.getByRole("list", { name: "Reps côte à côte" }).scrollIntoViewIfNeeded();
    if (process.env.SHOTS) await page.getByRole("list", { name: "Reps côte à côte" }).screenshot({ path: `${process.env.SHOTS}/reps-feet.png` });
    await page.evaluate(() => window.scrollTo(0, 0));
    await feet.tap();
  }
  await page.getByRole("slider").fill("0");
  await shot("reps-start");
  await page.getByRole("button", { name: "Agrandir la rep 1" }).tap();
  await shot("reps-large");
  await page.getByRole("button", { name: "Revoir au ralenti" }).tap();
  await expect(page.getByLabel("Vidéo de la rep 1 au ralenti")).toBeVisible();
  await shot("reps-slow");
  await page.getByRole("button", { name: "Fermer" }).tap();
  await page.getByLabel("Note de la série").fill("Garder le dos serré");

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByLabel("Note de la série")).toHaveValue("Garder le dos serré");
  await expect(page.getByRole("button", { name: "Agrandir la rep 1" })).toBeVisible();
  await analyse();
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  expect(elsewhere).toEqual([]);
});
