import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// A Program is built in the editor, exported, and imported back: the server holds the same
// Program twice. Every number is invented.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

type Row = Record<string, unknown>;
type ProgramDetail = Row & { id: string; weeks: (Row & { sessions: (Row & { prescriptions: Row[] })[] })[] };

const PLANNED = ["exercise_id", "sets", "reps_min", "reps_max", "amrap", "per_side", "percent_min", "percent_max", "rpe_min", "rpe_max", "load_kg", "emom_minutes", "superset_group", "note"];

const pick = (row: Row, keys: string[]) => Object.fromEntries(keys.map((k) => [k, row[k]]));

/** A Program as plain planned values: no ids, no timestamps. */
function planned(detail: ProgramDetail) {
  return {
    ...pick(detail, ["note", "competition_name", "competition_date"]),
    weeks: detail.weeks.map((w) => ({
      ...pick(w, ["position", "phase"]),
      sessions: w.sessions.map((s) => ({
        ...pick(s, ["position", "weekday", "name"]),
        prescriptions: s.prescriptions.map((p) => pick(p, ["position", ...PLANNED])),
      })),
    })),
  };
}

async function onServer(page: Page, id: string, weeks: number, prescriptions: number): Promise<ProgramDetail> {
  await expect
    .poll(
      async () => {
        const response = await page.request.get(`/api/programs/${id}`);
        if (!response.ok()) return "missing";
        const detail = (await response.json()) as ProgramDetail;
        const count = detail.weeks.flatMap((w) => w.sessions.flatMap((s) => s.prescriptions)).length;
        return `${detail.weeks.length} weeks, ${count} prescriptions`;
      },
      { timeout: 15_000 },
    )
    .toBe(`${weeks} weeks, ${prescriptions} prescriptions`);
  return (await (await page.request.get(`/api/programs/${id}`)).json()) as ProgramDetail;
}

async function deleteProgram(page: Page, id: string) {
  await page.goto(`/program/${id}/edit`);
  await page.getByRole("button", { name: "Supprimer le programme" }).click();
  await page.getByRole("button", { name: "Confirmer la suppression" }).click();
  await expect
    .poll(async () => ((await (await page.request.get("/api/programs")).json()) as { id: string }[]).some((p) => p.id === id), {
      timeout: 15_000,
    })
    .toBe(false);
}

// Programs this test created; deleted again even when an assertion fails half-way.
const created: string[] = [];

test.afterEach(async ({ page }) => {
  for (const id of created.splice(0)) {
    const response = await page.request.delete(`/api/programs/${id}`);
    expect([204, 404]).toContain(response.status());
  }
});

test("exports a Program and imports it back as the same Program", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({
    timeout: 15_000,
  });

  // Build: two Sessions of squats, the first 3 x 5-8 at 70-75 %, the second at RPE 8.
  await page.getByRole("link", { name: "Programme", exact: true }).click();
  await page.getByRole("link", { name: "Mes programmes" }).click();
  await page.getByLabel("Nouveau programme").fill("Bloc export e2e");
  await page.getByRole("button", { name: "Créer le programme" }).click();
  await expect(page.getByRole("heading", { name: "Modifier le programme" })).toBeVisible();
  const original = /\/program\/([^/]+)\/edit/.exec(page.url())![1]!;
  created.push(original);

  async function addSquat(session: string) {
    await page.getByRole("button", { name: `Ajouter un exercice à ${session}` }).click();
    await page.getByRole("searchbox").fill("squat");
    await page.getByRole("list", { name: "Résultats" }).getByRole("button", { name: /^Squat/ }).first().click();
  }
  await addSquat("Semaine 1 · Jour 1");
  await expect(page.getByLabel(/^Séries – squat/i)).toHaveCount(1);
  await page.getByLabel(/^Séries – squat/i).fill("3");
  await page.getByLabel(/^% – squat/i).fill("70");
  await page.getByRole("button", { name: "+ Séance" }).click();
  await addSquat("Semaine 1 · Jour 2");
  await expect(page.getByLabel(/^Séries – squat/i)).toHaveCount(2);
  await page.getByRole("button", { name: "+ Semaine" }).click();

  // Wait for both Weeks: the empty second one syncs after the Prescriptions.
  const before = await onServer(page, original, 2, 2);

  // Export: the phone syncs, then saves the server-built file.
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter en .xlsx" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Bloc export e2e.xlsx");
  const workbook = await readFile((await download.path())!);

  // Import it back: every name is the Athlete's own, so nothing waits for review.
  await page.goto("/program/import");
  await page.getByLabel("Fichier .xlsx").setInputFiles({
    name: "Bloc export e2e.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: workbook,
  });
  await expect(page.getByText(/Bloc export e2e : 2 semaine\(s\), \d séance\(s\), 2 exercice\(s\) prescrit\(s\)/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Points à vérifier dans le fichier" })).toContainText("Tout a été lu.");
  await page.getByRole("button", { name: "C'est le bon fichier, continuer" }).click();
  await expect(page.getByRole("list", { name: "Reconnus" })).toHaveText("« Squat » → Squat");
  await expect(page.getByRole("list", { name: "À vérifier" })).toHaveCount(0);
  await page.getByRole("button", { name: "Continuer" }).click();
  await page.getByRole("button", { name: "Créer le programme" }).click();
  await expect(page.getByRole("heading", { name: "Modifier le programme" })).toBeVisible();
  const copy = /\/program\/([^/]+)\/edit/.exec(page.url())![1]!;
  created.push(copy);
  expect(copy).not.toBe(original);

  const after = await onServer(page, copy, 2, 2);
  expect(after.name).toBe(before.name);
  expect(planned(after)).toEqual(planned(before));

  // The blank template and the training data download too.
  await page.goto("/program/list");
  const template = page.waitForEvent("download");
  await page.getByRole("button", { name: "Télécharger le modèle vierge" }).click();
  expect((await template).suggestedFilename()).toBe("oritank-modele.xlsx");
  await page.getByRole("link", { name: "Réglages" }).click();
  const journal = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter mon journal (.xlsx)" }).click();
  expect((await journal).suggestedFilename()).toMatch(/^oritank-journal-\d{4}-\d{2}-\d{2}\.xlsx$/);

  // Clean up: the other specs share this account and expect it to hold no Program.
  await deleteProgram(page, copy);
  await deleteProgram(page, original);
});
