import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run and an
// account from `oritank create-account`, the first one. Run with E2E_EMAIL and E2E_PASSWORD set.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

test("a guest trains on the demo, offline included, then leaves", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByRole("button", { name: "Essayer sans compte" }).tap();
  await expect(page.getByRole("complementary", { name: "Démo" })).toContainText("demain à");
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: "Programme", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Bloc de démonstration" })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Bloc de démonstration" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Démo" })).toBeVisible();
  await context.setOffline(false);

  await page.getByRole("button", { name: "Quitter" }).tap();
  await page.getByRole("button", { name: "Tout effacer" }).tap();
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
});

test("the owner invites someone, who joins on their own phone and later deletes the account", async ({ page, browser, baseURL }) => {
  await page.goto("/");
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).tap();
  await page.getByRole("link", { name: "Réglages" }).tap();
  await page.getByLabel("Pour qui ?").fill("Sam");
  await page.getByRole("button", { name: "Créer le lien" }).tap();
  const link = await page.getByText(/\/join#/).innerText();

  const theirs = await browser.newContext({ baseURL, hasTouch: true, isMobile: true, viewport: { width: 412, height: 839 } });
  const phone = await theirs.newPage();
  await phone.goto(link);
  await phone.getByLabel("E-mail").fill(`sam-${Date.now()}@example.com`);
  await phone.getByLabel("Mot de passe").fill("another horse battery");
  await phone.getByRole("button", { name: "Créer mon compte" }).tap();
  await expect(phone.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("list", { name: "Invitations" })).toContainText("A créé son compte");

  await phone.getByRole("link", { name: "Réglages" }).tap();
  await phone.getByRole("button", { name: "Supprimer mon compte" }).tap();
  await phone.getByLabel("Mot de passe actuel").fill("another horse battery");
  await phone.getByRole("button", { name: "Tout supprimer pour toujours" }).tap();
  await expect(phone.getByText("Compte supprimé, avec tout son contenu.")).toBeVisible();
  await theirs.close();

  await page.reload();
  const list = page.getByRole("list", { name: "Invitations" });
  await expect(list).toContainText("A supprimé son compte");
  await list.getByRole("button", { name: "Retirer" }).first().tap();
  await list.getByRole("button", { name: "Confirmer" }).tap();
  await expect(list).toBeHidden();
});
