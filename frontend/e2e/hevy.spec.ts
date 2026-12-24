import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// The Hevy export is built here in Hevy's API shape; every title, id, load and date is invented.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

type Detail = {
  id: string;
  started_at: string;
  note: string | null;
  blocks: { note: string | null; kind: string; group_id: string | null; sets: { set_type: string; drop_step: number; load_kg: number | null; bodyweight_kg: number | null }[] }[];
};

function hevyExport(run: number, weighted: string) {
  const set = (type: string, weight_kg: number | null, reps: number | null, extra = {}) => ({
    type,
    weight_kg,
    reps,
    distance_meters: null,
    duration_seconds: null,
    rpe: null,
    ...extra,
  });
  return {
    page: 1,
    page_count: 1,
    workouts: [
      {
        id: `e2e-${run}-1`,
        title: "Invented lower day",
        description: "e2e",
        start_time: "2019-01-07T17:00:00+00:00",
        end_time: "2019-01-07T18:00:00+00:00",
        exercises: [
          {
            index: 0,
            title: "Squat",
            notes: null,
            exercise_template_id: "E2E0000A",
            superset_id: null,
            sets: [set("warmup", 40, 5), set("normal", 60, 5, { rpe: 7 }), set("failure", 55, 8)],
          },
        ],
      },
      {
        id: `e2e-${run}-2`,
        title: "Invented pull day",
        description: null,
        start_time: "2019-01-09T17:00:00+00:00",
        end_time: "2019-01-09T18:00:00+00:00",
        exercises: [
          {
            index: 0,
            title: weighted,
            notes: "invented note",
            exercise_template_id: "E2E0000B",
            superset_id: null,
            sets: [set("normal", 10, 5), set("dropset", 5, 4), set("dropset", 0, 3)],
          },
          {
            index: 1,
            title: "Invented run",
            notes: null,
            exercise_template_id: "E2E0000C",
            superset_id: null,
            sets: [set("normal", null, null, { distance_meters: 1000, duration_seconds: 300 })],
          },
        ],
      },
    ],
    exercise_templates: [
      { id: "E2E0000A", type: "weight_reps" },
      { id: "E2E0000B", type: "bodyweight_weighted" },
      { id: "E2E0000C", type: "distance_duration" },
    ],
    routines: [{ id: "e2e-routine", title: "Invented routine" }],
  };
}

test("imports a Hevy export, reviewed, and a second run adds nothing", async ({ page }) => {
  const run = Date.now();
  const weighted = `Pull e2e ${run}`;
  const file = {
    name: "hevy e2e.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(hevyExport(run, weighted))),
  };

  await page.goto("/");
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  // One visit caches the catalog, which the load kind step reads.
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole("link", { name: "Historique", exact: true }).click();
  await page.getByRole("link", { name: "Importer l'historique Hevy" }).click();
  await page.getByLabel("Fichier .json").setInputFiles(file);

  await expect(page.getByText(/^2 nouvelles séances, du/)).toBeVisible();
  const report = page.getByRole("region", { name: "Non importé" });
  await expect(report.getByRole("list", { name: "Routines (jamais importées)" })).toBeVisible();
  await expect(report.getByRole("list", { name: "Séries de cardio ou de distance" })).toContainText("Invented run");

  // Settle every unknown name: the closest match for Squat, a New Exercise for the invented one.
  const pending = page.getByRole("list", { name: "À vérifier" });
  while (await pending.isVisible()) {
    const item = pending.getByRole("group").first();
    const name = await item.locator("legend").textContent();
    const radios = item.getByRole("radio");
    if (name === weighted || (await radios.count()) <= 3) await item.getByRole("radio", { name: "Nouvel exercice" }).check();
    else await radios.first().check();
    await pending.getByRole("button", { name: "Confirmer" }).first().click();
    await expect(page.getByRole("group", { name: name! })).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Continuer" }).click();

  // The new Exercise gets Hevy's load kind: its weight is added load.
  const kinds = page.getByRole("region", { name: "Type de charge" });
  await kinds.getByRole("combobox", { name: weighted }).selectOption("weighted_bodyweight");
  const bodyweight = page.getByLabel("Poids du corps (kg)");
  if (await bodyweight.isVisible()) await bodyweight.fill("77,5");
  await page.getByRole("button", { name: "Importer 2 séances" }).click();
  await expect(page.getByRole("status")).toHaveText("2 séances importées (6 séries).", { timeout: 15_000 });

  // The server wrote them; the phone pulled them into its history.
  await page.getByRole("link", { name: "Voir les séances" }).click();
  await page.getByRole("searchbox").fill(weighted);
  await expect(page.getByRole("list", { name: "Séances passées" })).toContainText(weighted);

  const listed = (await (await page.request.get("/api/workouts?limit=500")).json()) as { id: string; started_at: string; note: string | null }[];
  const imported = listed.filter((w) => w.started_at.startsWith("2019-01-0") && w.note?.startsWith("Invented"));
  expect(imported).toHaveLength(2);
  const pull = imported.find((w) => w.note!.startsWith("Invented pull day"))!;
  const detail = (await (await page.request.get(`/api/workouts/${pull.id}`)).json()) as Detail;
  expect(detail.blocks[0]!.note).toBe("invented note");
  expect(detail.blocks).toHaveLength(1);
  expect(detail.blocks[0]!.sets.map((s) => [s.set_type, s.drop_step, s.load_kg])).toEqual([
    ["drop", 0, 10],
    ["drop", 1, 5],
    ["drop", 2, 0],
  ]);
  expect(detail.blocks[0]!.sets.every((s) => s.bodyweight_kg !== null)).toBe(true);

  // Running the same file again adds nothing.
  await page.getByRole("link", { name: "Importer l'historique Hevy" }).click();
  await page.getByLabel("Fichier .json").setInputFiles(file);
  await expect(page.getByText("Rien de nouveau à importer.")).toBeVisible();
  await expect(page.getByText("2 séances déjà importées (ignorées)")).toBeVisible();

  // Clean up: the other specs share this account. Deleted imports stay deleted.
  for (const w of imported) expect((await page.request.delete(`/api/workouts/${w.id}`)).status()).toBe(204);
  const weighIns = (await (await page.request.get("/api/weigh-ins")).json()) as { id: string; measured_on: string }[];
  for (const w of weighIns.filter((w) => w.measured_on.startsWith("2019-01-0"))) {
    expect((await page.request.delete(`/api/weigh-ins/${w.id}`)).status()).toBe(204);
  }
});
