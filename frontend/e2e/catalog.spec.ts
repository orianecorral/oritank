import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

test("browses and searches the Exercise Catalog with the network off", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");

  const results = page.getByRole("list", { name: "Résultats" });
  await expect(results.getByRole("listitem").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/exercices$/).first()).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Exercices" })).toBeVisible();
  await page.getByRole("searchbox").fill("tractions lestees");
  await expect(results.getByRole("listitem").first()).toContainText("Traction lestée");
  await page.getByRole("searchbox").fill("squat");
  await expect(results.getByRole("listitem").first()).toContainText("Squat");
  await page.getByRole("button", { name: "Tractions" }).click();
  await page.getByRole("searchbox").fill("");
  await expect(results.getByRole("listitem").first()).toBeVisible();

  await context.setOffline(false);
  await page.getByRole("link", { name: "Réglages" }).click();
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
});
