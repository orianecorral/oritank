import { type Page, expect, test } from "@playwright/test";

// Full-stack (#30): a Superset and an EMOM logged with the network off. Same backend and
// account as workout.spec.ts; run with E2E_EMAIL and E2E_PASSWORD set.
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

/** Open the builder, pick its Exercises by search text, and create the group. */
async function buildGroup(page: Page, kind: "Superset" | "EMOM", searches: string[], minutes?: string) {
  await page.getByRole("button", { name: "+ Superset ou EMOM" }).click();
  const builder = page.getByRole("region", { name: "Nouveau superset ou EMOM" });
  await builder.getByRole("radio", { name: kind }).click();
  if (minutes) await builder.getByLabel("Durée (minutes)").fill(minutes);
  for (const text of searches) {
    await builder.getByRole("searchbox").fill(text);
    await builder.getByRole("list", { name: "Résultats" }).getByRole("button").first().click();
  }
  await builder.getByRole("button", { name: "Ajouter" }).click();
  await expect(builder).toBeHidden();
}

test("logs a Superset and an EMOM with the network off", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByLabel("E-mail").fill(email!);
  await page.getByLabel("Mot de passe").fill(password!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({
    timeout: 15_000,
  });

  await context.setOffline(true);
  await page.getByRole("link", { name: "Aujourd'hui", exact: true }).click();
  await page.getByRole("button", { name: "Séance libre" }).click();

  // A Superset of two Exercises: A and B tables on one rail, a round added.
  await buildGroup(page, "Superset", ["squat", "tractions lestees"]);
  await expect(page.getByTestId("superset-rail")).toBeVisible();
  const a = page.getByRole("table", { name: /^Carnet de A · /i });
  const b = page.getByRole("table", { name: /^Carnet de B · /i });
  await expect(a.getByRole("row")).toHaveCount(4); // header + 3 rounds
  await page.getByRole("button", { name: "+ Tour" }).click();
  await expect(a.getByRole("row")).toHaveCount(5);
  await expect(b.getByRole("row")).toHaveCount(5);
  for (const t of [a, b]) {
    for (const n of [1, 2, 3, 4]) {
      await t.getByLabel(`Charge série ${n}`).fill("20");
      await t.getByLabel(`Reps série ${n}`).fill("5");
    }
  }
  for (const t of [a, b]) for (const n of [1, 2, 3, 4]) await t.getByLabel(`Série ${n} faite`).click();
  // Done, it closes to chips and the EMOM below opens later.
  await expect(a).toBeHidden();
  await expect(page.getByRole("list", { name: /^Séries de A · /i }).getByRole("listitem")).toHaveCount(4);

  // An EMOM of 4 minutes: the clock runs, a minute is marked by hand, another cycles.
  await buildGroup(page, "EMOM", ["squat"], "4");
  const timer = page.getByRole("timer");
  await expect(timer).toHaveText("1:00");
  await page.getByRole("button", { name: "Démarrer" }).click();
  await expect(timer).not.toHaveText("1:00", { timeout: 5_000 });
  await page.getByRole("button", { name: "Pause" }).click();
  const paused = await timer.textContent();
  await page.waitForTimeout(1_500);
  await expect(timer).toHaveText(paused!);
  await page.getByRole("button", { name: "Reprendre" }).click();
  await page.getByRole("button", { name: "Minute 1 faite ✓" }).click();
  await expect(page.getByRole("button", { name: "Minute 1 ✓" })).toBeDisabled();
  const minute3 = page.getByRole("button", { name: /^Minute 3, / });
  await minute3.click();
  await expect(minute3).toHaveAccessibleName(/faite/);
  await minute3.click();
  await expect(minute3).toHaveAccessibleName(/manquée/);

  // Still offline: reload from the service worker; the minutes are kept.
  await page.reload();
  await expect(page.getByRole("button", { name: /^Minute 3, / })).toHaveAccessibleName(/manquée/);
  await expect(page.getByRole("button", { name: /^Minute 1, / })).toHaveAccessibleName(/faite/);

  await page.getByRole("button", { name: "Supprimer la séance" }).click();
  await page.getByRole("button", { name: "Confirmer la suppression" }).click();
  await context.setOffline(false);
});
