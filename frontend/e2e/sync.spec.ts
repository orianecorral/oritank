import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// Log offline, reconnect, and the server has the rows (#31).
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

type WeighIn = { id: string; bodyweight_kg: number; measured_on: string };
type Workout = { id: string; note: string | null; finished_at: string | null };

test("rows logged offline reach the server on reconnect", async ({ page, context }) => {
  await page.goto("/");
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });

  const before = (await (await page.request.get("/api/weigh-ins")).json()) as WeighIn[];
  const workoutsBefore = (await (await page.request.get("/api/workouts")).json()) as Workout[];

  await context.setOffline(true);
  // An invented bodyweight, and an empty Workout started and finished.
  await page.getByRole("button", { name: "Me peser" }).click();
  await page.getByLabel("Poids du corps (kg)").fill("61,3");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText(/Dernière pesée : 61,3 kg/)).toBeVisible();
  await page.getByRole("button", { name: "Séance libre" }).click();
  await page.getByRole("button", { name: "Terminer la séance" }).click();
  await expect(page.getByRole("button", { name: /^\d+ modifications? en attente de synchronisation$/ })).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });

  const after = (await (await page.request.get("/api/weigh-ins")).json()) as WeighIn[];
  const added = after.filter((w) => !before.some((b) => b.id === w.id));
  expect(added.map((w) => w.bodyweight_kg)).toEqual([61.3]);
  const workouts = (await (await page.request.get("/api/workouts")).json()) as Workout[];
  const newWorkouts = workouts.filter((w) => !workoutsBefore.some((b) => b.id === w.id));
  expect(newWorkouts).toHaveLength(1);
  expect(newWorkouts[0]!.finished_at).not.toBeNull();

  // Clean up on the server; the next pull brings the tombstones to the phone.
  for (const row of added) expect((await page.request.delete(`/api/weigh-ins/${row.id}`)).status()).toBe(204);
  for (const row of newWorkouts) expect((await page.request.delete(`/api/workouts/${row.id}`)).status()).toBe(204);
});
