import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run. Google is played
// by routes; the file is the demo Program itself, exported then read back by the real importer.
test.skip(!process.env.E2E_EMAIL, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

type Row = { exercise: string; sets: number; note: string | null };
type Draft = { weeks: { number: number; phase: string | null; sessions: { rows: Row[] }[] }[] };

test("follows a Google Drive file and takes its changes with the network off", async ({ page, context }) => {
  const shot = async (name: string) => {
    if (!process.env.SHOTS) return;
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  };
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByRole("button", { name: "Essayer sans compte" }).tap();
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });

  const programs = (await (await page.request.get("/api/programs")).json()) as { id: string; active: boolean }[];
  const { id } = programs.find((p) => p.active)!;
  const exported = await (await page.request.get(`/api/programs/${id}/export`)).body();
  const imported = await page.request.post("/api/programs/import?filename=bloc.xlsx", {
    data: exported,
    headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  });
  const draft = (await imported.json()) as Draft;
  // The coach's edit: one more set and a note on the last Session.
  const row = draft.weeks.at(-1)!.sessions.at(-1)!.rows[0]!;
  row.sets += 1;
  row.note = "Pause en bas";
  // And the beginning of a Week the Program does not have yet.
  const late = structuredClone(draft.weeks.at(-1)!);
  late.sessions = late.sessions.slice(0, 2);
  draft.weeks.push({ ...late, number: late.number + 1, phase: "Suite" });

  await context.route("**/api/drive/config", (r) => r.fulfill({ json: { client_id: "client-1" } }));
  await context.route("**/api/drive/connect", (r) => r.fulfill({ json: { refresh_token: "invented" } }));
  await context.route("**/api/drive/read", (r) => r.fulfill({ json: { name: "Bloc du coach", modified: "v1", draft } }));
  await context.route("https://accounts.google.com/**", (r) => {
    const asked = new URL(r.request().url()).searchParams;
    expect(asked.get("scope")).toBe("https://www.googleapis.com/auth/drive.file");
    const back = `${asked.get("redirect_uri")}?state=${asked.get("state")}&code=one-time&picked_file_ids=file-1`;
    return r.fulfill({ status: 302, headers: { location: back } });
  });

  await page.goto(`/program/${id}/edit`);
  const setting = page.getByRole("region", { name: "Google Drive" });
  await setting.scrollIntoViewIfNeeded();
  await shot("1-link");
  await setting.getByRole("button", { name: "Relier un fichier Drive" }).tap();

  await expect(page.getByRole("heading", { name: "Mise à jour du programme" })).toBeVisible();
  await context.setOffline(true);
  await page.getByRole("link", { name: "Aujourd'hui", exact: true }).tap();
  const news = page.getByRole("link", { name: /Ton programme a changé dans Drive/ });
  await expect(news).toContainText("3 séances à regarder");
  await shot("2-news");
  await news.tap();
  const card = page.getByRole("article");
  await expect(card).toHaveCount(3);
  await expect(card.first()).toContainText("Pause en bas");
  // The Program has that one already: it stays unless it is ticked. Only the missing ones are.
  await expect(card.first().getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Mettre à jour 2 séances" })).toBeVisible();
  await shot("3-review");
  await card.first().getByRole("checkbox").tap();
  await page.getByRole("button", { name: "Mettre à jour 3 séances" }).tap();
  await expect(page.getByText("3 séances mises à jour.")).toBeVisible();
  await shot("4-done");
  await page.getByRole("link", { name: "Donner un jour aux nouvelles séances" }).tap();
  const waiting = page.getByRole("region", { name: "2 nouvelles séances sans jour" });
  await expect(waiting.getByRole("heading")).toHaveCount(2);
  await shot("5-new-week");
  await waiting.getByRole("button", { name: "Placer sur ces jours" }).tap();
  await expect(page.getByText("2 séances placées.")).toBeVisible();
  await expect(waiting).toHaveCount(0);
  await shot("6-placed");
  await context.setOffline(false);

  await expect
    .poll(
      async () => {
        const program = (await (await page.request.get(`/api/programs/${id}`)).json()) as {
          weeks: { sessions: { prescriptions: { sets: number; note: string | null }[] }[] }[];
        };
        return program.weeks.at(-2)!.sessions.at(-1)!.prescriptions[0];
      },
      { timeout: 15_000 },
    )
    .toMatchObject({ sets: row.sets, note: "Pause en bas" });

  // The same file picked from the import page goes on with the Program in use: nothing is redone.
  await page.goto("/program/import");
  await page.getByRole("button", { name: "Choisir dans Google Drive" }).tap();
  await expect(page.getByText(/Tu as déjà un programme en cours/)).toBeVisible();
  await shot("7-join");
  await page.getByRole("button", { name: "Ajouter seulement ce qui manque" }).tap();
  await expect(page.getByText("Ton programme est à jour avec le fichier.")).toBeVisible();
  const after = (await (await page.request.get("/api/programs")).json()) as unknown[];
  expect(after).toHaveLength(programs.length);
});
