import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// A set and its rest in Gym Mode with the network off, a reload in the middle, then the sync.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

type Workout = { blocks: { sets: { load_kg: number | null; reps: number | null; rpe: number | null; done_at: string | null }[] }[] };

test("logs a set and rests in Gym Mode with the network off", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Séance", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });

  await context.setOffline(true);
  await page.getByRole("link", { name: "Séance", exact: true }).tap();
  await page.getByRole("button", { name: "Séance libre" }).tap();
  await page.getByRole("searchbox").fill("squat");
  await page.getByRole("list", { name: "Résultats" }).getByRole("button", { name: /^Squat/ }).first().tap();
  await page.getByRole("link", { name: "Mode salle" }).tap();
  await expect(page.getByText("Série 1 sur 3")).toBeVisible();
  const id = page.url().split("/").at(-2)!;

  await page.getByLabel("Charge", { exact: true }).tap();
  await page.getByLabel("Charge", { exact: true }).fill("60");
  await page.getByLabel("Charge", { exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: /De chaque côté/ })).toContainText("20");
  await page.getByLabel("Reps", { exact: true }).tap();
  await page.getByLabel("Reps", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Série faite" }).tap();
  await expect(page.getByRole("timer")).toBeVisible();
  // The way on is on the screen, not under its edge.
  await expect(page.getByRole("button", { name: "Je repars" })).toBeInViewport({ ratio: 1 });

  // The rest goes on through a reload, still offline.
  await page.reload();
  await expect(page.getByRole("timer")).toHaveText(/^2:|^3:00/);
  await page.getByRole("button", { name: "Une rep de moins" }).tap();
  await page.getByRole("button", { name: "RPE 9", exact: true }).tap();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Je repars" }).tap();
  await expect(page.getByText("Série 2 sur 3")).toBeVisible();
  await expect(page.getByLabel("Charge", { exact: true })).toHaveValue("60");
  // Out of Gym Mode, the set is in the logbook.
  await page.getByRole("button", { name: "Carnet", exact: true }).tap();
  await expect(page.getByLabel("Reps série 1")).toHaveValue("4");

  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  const workout = (await (await page.request.get(`/api/workouts/${id}`)).json()) as Workout;
  const first = workout.blocks[0]?.sets[0];
  expect(first).toMatchObject({ load_kg: 60, reps: 4, rpe: 9 });
  expect(first?.done_at).not.toBeNull();
  expect((await page.request.delete(`/api/workouts/${id}`)).status()).toBe(204);
});
