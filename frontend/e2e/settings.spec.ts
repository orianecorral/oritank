import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000, and its owner's account.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
test.skip(!email || !password, "needs a running backend");

test("opens Settings with the network off, and with a part that cannot be shown", async ({ page, context }) => {
  const shot = async (name: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  };
  await page.goto("/");
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).tap();
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.goto("/settings");
  await expect(page.getByText("Langue et fuseau horaire indisponibles sans connexion.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Se déconnecter" })).toBeVisible();
  await shot("settings-offline");

  // A watch link this version cannot read.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const open = indexedDB.open("oritank");
      open.onsuccess = () => resolve(open.result);
    });
    const tx = db.transaction("meta", "readwrite");
    tx.objectStore("meta").put({
      key: "garmin:link",
      value: { key: null, expires_on: null, done_at: "not a date", tried_at: new Date().toISOString(), refused: false },
    });
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
  });
  await page.reload();
  const broken = page.getByRole("alert");
  await expect(broken).toContainText("n'a pas pu s'afficher");
  await expect(page.getByRole("heading", { name: "Cycle menstruel" })).toBeVisible();
  await broken.scrollIntoViewIfNeeded();
  await shot("settings-broken");
  await page.getByRole("link", { name: "Programme", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Programme", exact: true })).toBeVisible();
});
