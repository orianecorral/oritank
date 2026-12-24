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
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });

  await context.setOffline(true);
  await page.getByRole("link", { name: "Aujourd'hui", exact: true }).tap();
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

type Rx = { id: string; note: string | null; deleted_at?: string | null };
type LoggedWorkout = { blocks: { sets: { position: number; set_type: string; load_kg: number | null; done_at: string | null }[] }[] };

test("adds warm-ups and rests as the Program says, with the network off", async ({ page, context }) => {
  const shot = async (name: string) => {
    if (!process.env.SHOTS) return;
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  };
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByRole("button", { name: "Essayer sans compte" }).tap();
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  // The coach's rest, where the import writes it.
  const programs = (await (await page.request.get("/api/programs")).json()) as { id: string; active: boolean }[];
  const program = (await (await page.request.get(`/api/programs/${programs.find((p) => p.active)!.id}`)).json()) as {
    weeks: { sessions: { prescriptions: Rx[] }[] }[];
  };
  for (const rx of program.weeks.flatMap((w) => w.sessions.flatMap((s) => s.prescriptions))) {
    const { id: rxId, ...fields } = rx;
    const data = { ...fields, deleted_at: undefined, note: "Repos: 2 min 30", updated_at: new Date().toISOString() };
    const saved = await page.request.put(`/api/prescriptions/${rxId}`, { data });
    expect(saved.ok()).toBe(true);
  }
  await page.reload();
  // The Session of the day shows its Prescriptions' notes once they came down.
  await page.getByRole("link", { name: "Détails, ou déjà faite" }).first().tap();
  await expect(page.getByText(/Repos: 2 min 30/).first()).toBeVisible({ timeout: 15_000 });

  await context.setOffline(true);
  await page.getByRole("link", { name: "Programme", exact: true }).tap();
  await page.getByRole("button", { name: "Liste" }).tap();
  await page.getByRole("button", { name: /^Commencer Semaine 4 · Jour 1/ }).tap();
  await page.getByRole("link", { name: "Mode salle" }).tap();
  const id = page.url().split("/").at(-2)!;
  await shot("1-set");
  await page.getByRole("button", { name: "+ Échauffement" }).tap();
  const sheet = page.getByRole("dialog");
  await shot("2-sheet");
  const count = await sheet.getByRole("group", { name: /^Échauffement/ }).count();
  await sheet.getByRole("button", { name: /^Ajouter/ }).tap();
  await expect(page.getByText(`Échauffement 1 sur ${count}`)).toBeVisible();
  await shot("3-warmup");
  for (let i = 0; i < count; i++) {
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Série faite" }).tap();
    await expect(page.getByRole("timer")).toHaveText(/^1:/);
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Je repars" }).tap();
  }
  await expect(page.getByText(/^Série 1 sur/)).toBeVisible();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Série faite" }).tap();
  await expect(page.getByRole("timer")).toHaveText(/^2:[23]/);
  await expect(page.getByText(/Prévu par ton programme/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Je repars" })).toBeInViewport({ ratio: 1 });
  await shot("4-rest");
  await page.getByRole("button", { name: "Carnet", exact: true }).tap();
  await shot("5-logbook");

  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  const workout = (await (await page.request.get(`/api/workouts/${id}`)).json()) as LoggedWorkout;
  const sets = [...workout.blocks[0]!.sets].sort((a, b) => a.position - b.position);
  expect(sets.map((s) => s.position)).toEqual(sets.map((_, i) => i));
  expect(sets.slice(0, count).every((s) => s.set_type === "warmup" && s.done_at !== null)).toBe(true);
  expect(sets[count]).toMatchObject({ set_type: "working" });
});
