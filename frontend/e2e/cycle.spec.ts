import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000. A guest, so every date is invented and erased after.
test.skip(!process.env.E2E_EMAIL, "needs a running backend");

const ago = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

test("notes periods with the network off, then sends them", async ({ page, context }) => {
  const shot = async (name: string) => {
    if (!process.env.SHOTS) return;
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  };
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByRole("button", { name: "Essayer sans compte" }).tap();
  await expect(page.getByRole("region", { name: "Ta journée" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Non merci" }).tap();
  await context.setOffline(true);

  await page.getByRole("link", { name: "Réglages" }).tap();
  await page.getByRole("button", { name: "Activer", exact: true }).tap();
  await page.getByRole("link", { name: "Ouvrir mon cycle" }).tap();
  await page.getByRole("button", { name: "Ajouter des règles passées" }).tap();
  const sheet = page.getByRole("dialog");
  for (const [from, to] of [[68, 64], [39, 35], [11, 7]] as const) {
    await sheet.getByLabel("Premier jour").fill(ago(from));
    await sheet.getByLabel("Dernier jour (facultatif)").fill(ago(to));
    await sheet.getByRole("button", { name: "Ajouter", exact: true }).tap();
    await expect(sheet.getByLabel("Premier jour")).toHaveValue("");
  }
  await sheet.getByRole("button", { name: "Fermer" }).tap();
  await page.getByRole("button", { name: "Coller une liste" }).tap();
  await sheet.getByLabel("Liste de dates").fill(`${ago(97)} - ${ago(93)}\n${ago(39)}`);
  await expect(sheet.getByText("1 date déjà notée, laissée de côté.")).toBeVisible();
  await shot("cycle-paste");
  await sheet.getByRole("button", { name: "Ajouter cette date" }).tap();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("table")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot("cycle");

  await page.reload();
  await page.getByRole("link", { name: "Aujourd'hui", exact: true }).tap();
  const row = page.getByRole("link", { name: /Jour 12 du cycle/ });
  await expect(row).toBeVisible();
  if (process.env.SHOTS) await row.screenshot({ path: `${process.env.SHOTS}/cycle-today.png` });
  await page.getByRole("link", { name: "Programme", exact: true }).tap();
  await page.getByRole("button", { name: "Programme", exact: true }).tap();
  await expect(page.locator(".cal-period").first()).toBeVisible();
  await shot("cycle-wall");

  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  const body = (await (await page.request.get("/api/sync/changes")).json()) as { changes: { periods: { start_on: string }[] } };
  expect(body.changes.periods.map((p) => p.start_on).sort()).toEqual([ago(97), ago(68), ago(39), ago(11)]);
});
