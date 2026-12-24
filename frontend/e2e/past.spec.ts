import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// A Workout forgotten at the time is logged on its day with the network off, then moved.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

type Workout = { id: string; started_at: string; finished_at: string | null };

test("logs a forgotten Workout on its day with the network off", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  const ago = (n: number) =>
    page.evaluate((days) => {
      const d = new Date();
      d.setDate(d.getDate() - days);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }, n);
  const dayOf = (iso: string) => page.evaluate((at) => new Date(at).toLocaleDateString("sv"), iso);

  await context.setOffline(true);
  await page.getByRole("link", { name: "Aujourd'hui", exact: true }).tap();
  await page.getByRole("button", { name: "Autre séance" }).tap();
  await page.getByRole("button", { name: "Noter une séance passée" }).tap();
  await page.getByLabel("Un autre jour").fill(await ago(12));
  await page.getByRole("button", { name: /^Noter : / }).tap();
  await expect(page.getByRole("button", { name: "Changer la date" })).toBeVisible();
  await expect(page.getByText("Séance passée, à compléter")).toBeVisible();
  const id = page.url().split("/").pop()!;
  await page.getByRole("searchbox").fill("squat");
  await page.getByRole("list", { name: "Résultats" }).getByRole("button", { name: /^Squat/ }).first().tap();
  await page.getByLabel("Charge série 1").fill("60");
  await page.getByLabel("Reps série 1").fill("5");
  await page.getByRole("button", { name: "Série 1 faite" }).tap();
  await page.getByRole("button", { name: "Terminer la séance" }).tap();
  await expect(page.getByText(/^Terminée/)).toBeVisible();
  await page.getByRole("button", { name: "Changer la date" }).tap();
  await page.getByRole("button", { name: "Avant-hier" }).tap();
  await page.getByRole("button", { name: /^Mettre au / }).tap();
  await expect(page.getByRole("dialog")).toBeHidden();

  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  const saved = (await (await page.request.get(`/api/workouts/${id}`)).json()) as Workout;
  expect(await dayOf(saved.started_at)).toBe(await ago(2));
  expect(saved.finished_at).toBe(saved.started_at);
  expect((await page.request.delete(`/api/workouts/${id}`)).status()).toBe(204);
});
