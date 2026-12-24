import { expect, test } from "@playwright/test";
import { xlsx } from "./xlsx";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// The workbook is generated here; every Exercise and number in it is invented.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

const HEADER = ["Semaine", "Jour", "Upper/Lower/Pullups", "Exercice", "Séries x Rep", "Charge", "RPE"];

type ProgramDetail = {
  name: string;
  active: boolean;
  weeks: { position: number; sessions: { name: string | null; prescriptions: Record<string, unknown>[] }[] }[];
};

test("imports an .xlsx, reviews it, and syncs the new Program to the server", async ({ page }) => {
  const invented = `Exo e2e ${Date.now()}`;
  const workbook = xlsx([
    [
      "Semaine 1",
      [
        HEADER,
        [1, "Jour 1", "Lower", "Squat", "3 x 5 @ 70%", null, null],
        [1, "Jour 1", "Upper", invented, "4 ou 5", 10, "8"],
      ],
    ],
    ["Notes", [["libre"]]],
  ]);

  await page.goto("/");
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  // One visit caches the catalog, which the tag merge reads.
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole("link", { name: "Programme", exact: true }).click();
  await page.getByRole("link", { name: "Mes programmes" }).click();
  await page.getByRole("link", { name: "Importer un fichier .xlsx" }).click();
  await page.getByLabel("Fichier .xlsx").setInputFiles({
    name: "bloc e2e.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: workbook,
  });

  // Every cell the reader could not use is shown with its sheet and row.
  await expect(page.getByText("bloc e2e : 1 semaine(s), 1 séance(s), 2 exercice(s) prescrit(s), 0 plan(s) de tentatives")).toBeVisible();
  const issues = page.getByRole("region", { name: "Points à vérifier dans le fichier" });
  await expect(issues.getByRole("list", { name: "Prescriptions non lues (gardées en note)" })).toHaveText(
    "Semaine 1, ligne 3 · Séries x Rep · 4 ou 5",
  );
  await expect(issues.getByRole("list", { name: "Feuilles ignorées" })).toHaveText("Notes");

  // The file's content is shown before anything else is asked.
  await expect(page.getByText("Contenu du fichier")).toBeVisible();
  await page.getByRole("button", { name: "C'est le bon fichier, continuer" }).click();

  // Settle every unknown name: the closest match for a known lift, a New Exercise otherwise.
  const pending = page.getByRole("list", { name: "À vérifier" });
  while (await pending.isVisible()) {
    const item = pending.getByRole("group").first();
    const name = await item.locator("legend").textContent();
    const radios = item.getByRole("radio");
    if (name === invented || (await radios.count()) <= 3) await item.getByRole("radio", { name: "Nouvel exercice" }).check();
    else await radios.first().check();
    await pending.getByRole("button", { name: "Confirmer" }).first().click();
    await expect(page.getByRole("group", { name: name! })).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Continuer" }).click();
  await page.getByRole("button", { name: "Créer le programme" }).click();

  await expect(page.getByRole("heading", { name: "Modifier le programme" })).toBeVisible();
  const programId = /\/program\/([^/]+)\/edit/.exec(page.url())![1]!;
  await expect(page.getByLabel("Nom du programme")).toHaveValue("bloc e2e");

  // The rows reach the server through the outbox, exactly as reviewed.
  await expect
    .poll(
      async () => {
        const response = await page.request.get(`/api/programs/${programId}`);
        if (!response.ok()) return 0;
        return ((await response.json()) as ProgramDetail).weeks.flatMap((w) => w.sessions.flatMap((s) => s.prescriptions)).length;
      },
      { timeout: 15_000 },
    )
    .toBe(2);
  const detail = (await (await page.request.get(`/api/programs/${programId}`)).json()) as ProgramDetail;
  expect(detail).toMatchObject({ name: "bloc e2e", active: false });
  const [squat, unread] = detail.weeks[0]!.sessions[0]!.prescriptions;
  expect(squat).toMatchObject({ sets: 3, reps_min: 5, percent_min: 70 });
  expect(unread).toMatchObject({ sets: 1, reps_min: null, load_kg: 10, rpe_min: 8, note: "Séries x Rep: 4 ou 5" });
  // "Jour 1" is a position, not a name (#35): the screen titles the Session "Jour 1" itself.
  expect(detail.weeks[0]!.sessions[0]!.name).toBeNull();

  // Clean up: the other specs share this account and expect it to hold no Program.
  await page.getByRole("button", { name: "Supprimer le programme" }).click();
  await page.getByRole("button", { name: "Confirmer la suppression" }).click();
  await expect(page.getByText("Aucun programme pour l'instant.")).toBeVisible();
  await expect
    .poll(async () => ((await (await page.request.get("/api/programs")).json()) as { id: string }[]).some((p) => p.id === programId), {
      timeout: 15_000,
    })
    .toBe(false);
});
