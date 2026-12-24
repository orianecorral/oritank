import { expect, test } from "@playwright/test";

// Full-stack check against a real backend on 127.0.0.1:8000 with an account created by
// `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set; skipped otherwise.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

test("signs in, changes settings, signs out against the real backend", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Réglages" }).click();
  await page.getByLabel("Langue").selectOption("en");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("status")).toHaveText("Settings saved.");

  await page.reload();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByLabel("Language").selectOption("fr");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Réglages enregistrés.");

  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  await page.goto("/progress");
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
});
