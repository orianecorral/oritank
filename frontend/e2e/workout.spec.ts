import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// Everything after sign-in runs in airplane mode: a whole Workout is logged offline.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

test("logs a whole Workout with the network off", async ({ page, context }) => {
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
  await page.getByRole("link", { name: "Aujourd'hui", exact: true }).click();

  // Weigh-in (invented value).
  await page.getByRole("button", { name: "Me peser" }).click();
  await page.getByLabel("Poids du corps (kg)").fill("72,5");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText(/Dernière pesée : 72,5 kg/)).toBeVisible();

  await page.getByRole("button", { name: "Séance libre" }).click();
  await expect(page.getByText("Aucun exercice pour l'instant.")).toBeVisible();

  // First Exercise: squat, external load.
  const search = page.getByRole("searchbox");
  await search.fill("squat");
  await page.getByRole("list", { name: "Résultats" }).getByRole("button", { name: /^Squat/ }).first().click();
  const squat = page.getByRole("table", { name: /^Carnet de squat/i });
  await expect(squat).toBeVisible();
  for (const [n, kg, reps] of [
    [1, "60", "5"],
    [2, "80", "5"],
    [3, "82,5", "4"],
  ] as const) {
    await page.getByLabel(`Charge série ${n}`).fill(kg);
    await page.getByLabel(`Reps série ${n}`).fill(reps);
  }
  await page.getByLabel("RPE série 3").selectOption("8.5");
  await page.getByLabel("Série 3 non comptée").click();
  for (const n of [1, 2, 3]) await page.getByLabel(`Série ${n} faite`).click();
  // The block closes to chips, the Uncounted set struck through.
  await expect(squat).toBeHidden();
  await expect(page.getByRole("list", { name: /^Séries de squat/i }).getByRole("listitem")).toHaveCount(3);

  // Second Exercise, added mid-Workout: weighted pull-up shows the total.
  await search.fill("tractions lestees");
  await page.getByRole("list", { name: "Résultats" }).getByRole("button").first().click();
  await expect(page.getByRole("table", { name: /^Carnet de/ })).toBeVisible();
  await page.getByLabel("Charge série 1").fill("10");
  await expect(page.getByText("82,5 kg au total").first()).toBeVisible();
  await page.getByLabel("Reps série 1").fill("6");
  await page.getByLabel("Série 1 faite").click();
  await expect(page.getByLabel("Série 1 faite")).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Terminer la séance" }).click();
  // Finishing stays on the Workout and shows its summary, computed on the phone (#36).
  const summary = page.getByRole("region", { name: "Bilan de la séance" });
  await expect(summary).toContainText("e1RM du jour");
  // Still offline, the Progress tab reads the phone too. (By URL: typing zoomed the page in,
  // so the bottom bar sits outside the visual viewport.)
  await page.goto("/progress?part=volume");
  await expect(page.getByRole("region", { name: "Séries difficiles par semaine" }).getByRole("img").first()).toBeVisible();
  await page.goto("/workout");
  await expect(page.getByRole("button", { name: "Séance libre" })).toBeVisible();

  // Still offline: reload from the service worker and find it in the list.
  await page.reload();
  await page.getByRole("link", { name: "Historique", exact: true }).click();
  const history = page.getByRole("list", { name: "Séances passées" });
  await expect(history.getByRole("listitem").first()).toContainText("4 séries faites");
  await history.getByRole("link").first().click();
  await expect(page.getByText("Terminée")).toBeVisible();
  await expect(page.getByRole("list", { name: /^Séries de squat/i }).getByRole("listitem").nth(2)).toHaveClass(
    /line-through/,
  );

  // Clean up so reruns start from an empty Workout tab on this account's phone storage.
  await page.getByRole("button", { name: "Supprimer la séance" }).click();
  await page.getByRole("button", { name: "Confirmer la suppression" }).click();
  await context.setOffline(false);
});
