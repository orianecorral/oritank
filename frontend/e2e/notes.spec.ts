import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// Notes, a tag and a Cue written with the network off reach the server on reconnect.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

type Workout = { id: string; note: string | null; blocks: { note: string | null; tags: string[] }[] };

test("notes written offline reach the server on reconnect", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });

  await context.setOffline(true);
  await page.getByRole("link", { name: "Aujourd'hui", exact: true }).click();
  await page.getByRole("button", { name: "Séance libre" }).click();
  await page.getByRole("searchbox").fill("squat");
  await page.getByRole("list", { name: "Résultats" }).getByRole("button", { name: /^Squat/ }).first().click();
  await page.getByRole("button", { name: "+ Note", exact: true }).tap();
  await page.getByLabel(/^Note sur squat/i).fill("Genoux dehors");
  await page.getByRole("button", { name: "technique" }).tap();
  await page.getByRole("button", { name: "OK", exact: true }).tap();
  await page.getByRole("button", { name: "+ Repère" }).tap();
  await page.getByLabel("Repère", { exact: true }).fill("Rack 14");
  await page.getByRole("button", { name: "Épingler" }).tap();
  await expect(page.getByRole("button", { name: "Modifier le repère : Rack 14" })).toBeVisible();
  await page.getByRole("button", { name: "+ Note de séance" }).tap();
  await page.getByLabel("Note de séance").fill("Bonne énergie");
  // Reloading offline straight after typing loses nothing.
  await page.reload();
  await expect(page.getByText("Bonne énergie")).toBeVisible();
  await expect(page.getByText("Genoux dehors").first()).toBeVisible();
  const id = page.url().split("/").pop()!;

  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  const workouts = (await (await page.request.get("/api/workouts")).json()) as Workout[];
  expect(workouts.find((w) => w.id === id)?.note).toBe("Bonne énergie");
  const mine = (await (await page.request.get(`/api/workouts/${id}`)).json()) as Workout;
  expect(mine.blocks).toMatchObject([{ note: "Genoux dehors", tags: ["technique"] }]);

  // Clean up: the Cue from the phone, the Workout on the server.
  await page.getByRole("button", { name: "Modifier le repère : Rack 14" }).tap();
  await page.getByLabel("Repère", { exact: true }).fill("");
  await page.getByRole("button", { name: "Épingler" }).tap();
  await expect(page.getByRole("button", { name: "Modifier le repère : Rack 14" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  expect((await page.request.delete(`/api/workouts/${id}`)).status()).toBe(204);
});
