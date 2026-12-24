import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an account
// from `oritank create-account`, the first one. Garmin itself is never called.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

test("the watch's data is read with the network off", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByRole("button", { name: "Essayer sans compte" }).tap();
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("region", { name: "Ta journée" })).toBeVisible({ timeout: 15_000 }); // the measures are on the phone
  await page.getByRole("button", { name: "Non merci" }).tap();
  if (process.env.SHOTS) await page.waitForTimeout(1200); // the title has risen
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/today.png` });
  await context.setOffline(true);
  await page.getByRole("region", { name: "Ta journée" }).getByRole("link").tap();
  await expect(page.getByRole("button", { name: "Forme", pressed: true })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("columnheader", { name: "Pas" })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/health.png` });
  await page.getByRole("link", { name: "Historique", exact: true }).tap();
  await page.getByRole("list", { name: "Séances passées" }).getByRole("link").first().tap();
  await expect(page.getByRole("region", { name: "Côté montre" }).getByRole("img")).toBeVisible();
  await context.setOffline(false);
});

test("the owner links the watch in Settings, then removes the key", async ({ page }) => {
  const asked: { api_key: string }[] = [];
  await page.route("**/api/garmin/sync", async (route) => {
    asked.push(route.request().postDataJSON() as { api_key: string });
    await route.fulfill({ json: { nights: 0, hearts: 0 } });
  });
  await page.goto("/");
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).tap();
  await page.getByRole("link", { name: "Réglages" }).tap();
  await page.getByLabel("Ta clé Garmin").fill("not-a-real-key");
  await page.getByRole("button", { name: "Relier ma montre" }).tap();
  await expect(page.getByText("C'est à jour.")).toBeVisible();
  expect(new Set(asked.map((a) => a.api_key))).toEqual(new Set(["not-a-real-key"]));
  await page.getByRole("button", { name: "Retirer la clé" }).tap();
  await expect(page.getByLabel("Ta clé Garmin")).toBeVisible();
});
