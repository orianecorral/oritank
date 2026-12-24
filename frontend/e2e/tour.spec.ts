import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run.
// A guest is offered the Guided Tour and takes it with the network off.
test.skip(!process.env.E2E_EMAIL, "needs a running backend");

test("a guest takes the guided tour with the network off", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByRole("button", { name: "Essayer sans compte" }).tap();
  await expect(page.getByRole("button", { name: "Tout est synchronisé" })).toBeVisible({ timeout: 15_000 });

  await context.setOffline(true);
  await page.getByRole("link", { name: "Faire la visite (1 min)" }).tap();
  const titles = ["Aujourd'hui", "Mode salle", "Programme", "Historique", "Progrès", "Même sans réseau"];
  for (const title of titles) {
    const card = page.getByRole("dialog", { name: title });
    await expect(card).toBeVisible();
    if (process.env.SHOTS) {
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${process.env.SHOTS}/${titles.indexOf(title) + 1}.png` });
    }
    if (title === "Programme") await page.reload(); // comes back to the same step
    await card.getByRole("button", { name: title === titles.at(-1) ? "C'est parti" : "Suivant", exact: true }).tap();
  }
  await expect(page.getByRole("button", { name: "Séance libre" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Bienvenue" })).toBeHidden();
  await context.setOffline(false);

  await page.getByRole("button", { name: "Quitter" }).tap();
  await page.getByRole("button", { name: "Tout effacer" }).tap();
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
});
