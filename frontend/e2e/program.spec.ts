import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// Everything after sign-in runs in airplane mode: a Program is built in the editor and run
// Session by Session offline. Every number is invented.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

test("builds a Program and runs it Session by Session with the network off", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  // One online visit caches the catalog.
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({
    timeout: 15_000,
  });

  await context.setOffline(true);

  // Build: a new Program with two Sessions of squats, the first at 75 % of a 120 kg max.
  await page.getByRole("link", { name: "Programme", exact: true }).click();
  await page.getByRole("link", { name: "Mes programmes" }).click();
  await page.getByLabel("Nouveau programme").fill("Bloc e2e");
  await page.getByRole("button", { name: "Créer le programme" }).click();
  await expect(page.getByRole("heading", { name: "Modifier le programme" })).toBeVisible();

  async function addSquat(session: string) {
    await page.getByRole("button", { name: `Ajouter un exercice à ${session}` }).click();
    await page.getByRole("searchbox").fill("squat");
    await page.getByRole("list", { name: "Résultats" }).getByRole("button", { name: /^Squat/ }).first().click();
  }
  await addSquat("Semaine 1 · Jour 1");
  const sets = page.getByLabel(/^Séries – squat/i);
  await expect(sets).toHaveCount(1);
  await sets.fill("2");
  await page.getByLabel(/^% – squat/i).fill("75");
  await page.getByRole("button", { name: "+ Séance" }).click();
  await addSquat("Semaine 1 · Jour 2");
  await expect(page.getByLabel(/^Séries – squat/i)).toHaveCount(2);
  await page.getByLabel(/^Max de référence – squat/i).fill("120");
  await page.getByRole("button", { name: "Rendre ce programme actif" }).click();
  await expect(page.getByText("Actif")).toBeVisible();

  // Run: today's Session is Day 1, its target worked out from the Reference Max.
  await page.getByRole("link", { name: "Programme", exact: true }).click();
  const today = page.getByRole("region", { name: "Séance du jour" });
  await expect(today).toContainText("Semaine 1 · Jour 1");
  await expect(today).toContainText("2 × 5 @ 90 kg · 75 %");
  await page.getByRole("button", { name: "Commencer la séance du jour" }).click();

  // The Workout is pre-filled with the targets and shows target vs actual.
  await expect(page.getByText("Cible : 2 × 5 @ 90 kg · 75 %")).toBeVisible();
  await expect(page.getByLabel("Charge série 1")).toHaveValue("90");
  await expect(page.getByLabel("Reps série 2")).toHaveValue("5");
  await expect(page.getByText("cible 90").first()).toBeVisible();
  await page.getByLabel("Reps série 2").fill("4"); // one rep short: the Session is modified
  for (const n of [1, 2]) await page.getByLabel(`Série ${n} faite`).click();
  await page.getByRole("button", { name: "Terminer la séance" }).click();

  // Back on the Program: Day 1 is logged, Day 2 is today's Session.
  await page.getByRole("link", { name: "Programme", exact: true }).click();
  await expect(today).toContainText("Semaine 1 · Jour 2");
  const week1 = page.getByRole("region", { name: "Semaine 1" });
  await expect(week1.getByRole("link").first()).toContainText("Modifiée");
  await week1.getByRole("link").first().click();
  await expect(page.getByText("Fait : 90 × 5, 90 × 4 · modifié")).toBeVisible();

  // Still offline after a reload, and the load was never adjusted.
  await page.reload();
  await expect(page.getByText("Fait : 90 × 5, 90 × 4 · modifié")).toBeVisible();
  await page.getByRole("link", { name: "← Programme" }).click();
  await page.getByRole("link", { name: "Modifier" }).click();
  await expect(page.getByLabel(/^Max de référence – squat/i)).toHaveValue("120");
  await expect(page.getByLabel(/^% – squat/i).first()).toHaveValue("75");

  // Clean up this phone's storage so reruns start from no Program.
  await page.getByRole("button", { name: "Supprimer le programme" }).click();
  await page.getByRole("button", { name: "Confirmer la suppression" }).click();
  await expect(page.getByText("Aucun programme pour l'instant.")).toBeVisible();
  await context.setOffline(false);
});
