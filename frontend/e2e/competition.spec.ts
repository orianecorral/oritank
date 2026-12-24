import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// A Competition (#39) is logged at the meet with the network off: every lift judged, the Total
// shown; on reconnect the server has the Competition and its Attempts. Every number is invented.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

type Workout = { id: string; ruleset: string | null; competition_name: string | null };
type WeighIn = { id: string };
type Detail = { blocks: { sets: { set_type: string; attempt_result: string | null; load_kg: number | null }[] }[] };

test("logs a Competition offline and syncs its Attempts", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  // One online visit caches the catalog, so the lifts have their names offline.
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({
    timeout: 15_000,
  });
  const weighInsBefore = (await (await page.request.get("/api/weigh-ins")).json()) as WeighIn[];

  await context.setOffline(true);
  await page.getByRole("link", { name: "Aujourd'hui", exact: true }).click();
  await page.getByRole("button", { name: "Autre séance" }).click();
  await page.getByRole("link", { name: "Nouvelle compétition" }).click();
  await page.getByLabel("Nom de la compétition").fill("Open e2e");
  await page.getByLabel("Fédération").selectOption({ label: "Final Rep" });
  await page.getByLabel("Pesée (kg)").fill("77,5");
  await page.getByRole("button", { name: "Commencer la compétition" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Open e2e" })).toBeVisible();

  const lifts: [string, number][] = [
    ["Muscle-up", 5],
    ["Traction", 30],
    ["Dips", 40],
    ["Squat", 140],
  ];
  for (const [lift, kg] of lifts) {
    const card = page.getByRole("listitem", { name: lift });
    await card.getByLabel(/^Charge de la 1re tentative/).fill(String(kg));
    await card.getByRole("button", { name: /^Valide : 1re tentative/ }).click();
  }
  // A missed second squat does not change the Total.
  const squat = page.getByRole("listitem", { name: "Squat" });
  await squat.getByLabel(/^Charge de la 2e tentative/).fill("150");
  await squat.getByRole("button", { name: /^Non valide : 2e tentative/ }).click();
  await expect(page.getByRole("status")).toHaveText("Total : 215 kg");

  // Still there after a reload, offline.
  await page.reload();
  await expect(page.getByRole("status")).toHaveText("Total : 215 kg");

  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  const workouts = (await (await page.request.get("/api/workouts")).json()) as Workout[];
  const meet = workouts.find((w) => w.competition_name === "Open e2e");
  expect(meet?.ruleset).toBe("final_rep");
  const detail = (await (await page.request.get(`/api/workouts/${meet!.id}`)).json()) as Detail;
  const judged = detail.blocks.flatMap((b) => b.sets).filter((s) => s.attempt_result !== null);
  expect(judged.map((s) => [s.load_kg, s.attempt_result])).toEqual([
    [5, "good"],
    [30, "good"],
    [40, "good"],
    [140, "good"],
    [150, "no"],
  ]);

  // Clean up on the server: the Competition and the Weigh-in it recorded.
  expect((await page.request.delete(`/api/workouts/${meet!.id}`)).status()).toBe(204);
  const weighIns = (await (await page.request.get("/api/weigh-ins")).json()) as WeighIn[];
  for (const row of weighIns.filter((w) => !weighInsBefore.some((b) => b.id === w.id))) {
    expect((await page.request.delete(`/api/weigh-ins/${row.id}`)).status()).toBe(204);
  }
});
