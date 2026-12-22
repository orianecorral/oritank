import { type Page, expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`. Run with E2E_EMAIL and E2E_PASSWORD set.
// A Program is put on the calendar and a Session dragged by touch, offline, then synced.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

type Detail = { weeks: { sessions: { planned_on: string | null }[] }[] };

/** A real finger: hold, slide, lift. */
async function drag(page: Page, from: string, to: string) {
  const touch = await page.context().newCDPSession(page);
  const centre = async (selector: string) => {
    const box = (await page.locator(selector).first().boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
  const [a, b] = [await centre(from), await centre(to)];
  await send("touchStart", a);
  await page.waitForTimeout(350);
  for (let k = 1; k <= 10; k++) {
    await send("touchMove", { x: a.x + ((b.x - a.x) * k) / 10, y: a.y + ((b.y - a.y) * k) / 10 });
    await page.waitForTimeout(20);
  }
  await send("touchEnd");
}

test("plans a Program and drags a Session to another day with the network off", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });

  await context.setOffline(true);
  await page.getByRole("link", { name: "Programme", exact: true }).tap();
  await page.getByRole("link", { name: "Mes programmes" }).tap();
  await page.getByLabel("Nouveau programme").fill("Calendrier e2e");
  await page.getByRole("button", { name: "Créer le programme" }).tap();
  await page.getByRole("button", { name: "+ Séance" }).tap();
  await page.getByRole("button", { name: "Rendre ce programme actif" }).tap();
  const id = page.url().split("/").at(-2)!;
  await page.getByRole("link", { name: "Programme", exact: true }).tap();
  await page.getByRole("link", { name: "Mettre sur le calendrier" }).tap();

  // From next Monday, on Mondays and Thursdays.
  const monday = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7 - ((d.getDay() + 6) % 7));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const day = (n: number) => new Date(Date.parse(`${monday}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel("À partir du").fill(monday);
  const days = page.getByRole("group", { name: "Jours d'entraînement" });
  while ((await days.getByRole("button", { pressed: true }).count()) > 0) await days.getByRole("button", { pressed: true }).first().tap();
  await days.getByRole("button", { name: "lun" }).tap();
  await days.getByRole("button", { name: "jeu" }).tap();
  await page.getByRole("button", { name: "Placer les séances" }).tap();

  await page.getByRole("button", { name: "Semaine suivante" }).tap();
  await expect(page.locator(`[data-day="${day(0)}"] [data-item]`)).toBeVisible();
  await drag(page, `[data-day="${day(0)}"] [data-item]`, `[data-day="${day(2)}"]`);
  await expect(page.locator(`[data-day="${day(2)}"] [data-item]`)).toBeVisible();
  // Onto a day already taken, the two change places.
  await drag(page, `[data-day="${day(2)}"] [data-item]`, `[data-day="${day(3)}"]`);
  await expect(page.getByText("« Jour 1 » et « Jour 2 » échangées.")).toBeVisible();
  // It survives a reload with the network still off.
  await page.reload();
  await page.getByRole("button", { name: "Programme", exact: true }).tap();
  await expect(page.locator(`[data-day="${day(3)}"] [data-item]`)).toHaveAccessibleName(/^Jour 1/);

  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  const detail = (await (await page.request.get(`/api/programs/${id}`)).json()) as Detail;
  expect(detail.weeks[0]!.sessions.map((s) => s.planned_on)).toEqual([day(3), day(2)]);
  expect((await page.request.delete(`/api/programs/${id}`)).status()).toBe(204);
});
