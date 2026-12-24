import { expect, test } from "@playwright/test";

// Full-stack: a real backend on 127.0.0.1:8000 with `oritank seed-catalog` run. A guest dictates a
// set in Gym Mode. The recogniser is a stand-in: a test browser has no microphone and no Google.
test.skip(!process.env.E2E_EMAIL, "needs a running backend and E2E_EMAIL / E2E_PASSWORD");

type Changes = { changes: { workout_sets: { id: string; load_kg: number | null; reps: number | null; rpe: number | null; done_at: string | null }[] } };

test("dictates a set and its RPE in Gym Mode", async ({ page }) => {
  await page.addInitScript(() => {
    const sentences = ["72,5 kilos 4 reps c'est fait", "3 reps RPE 9"];
    class Stub {
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        setTimeout(() => {
          this.onresult?.({ results: [[{ transcript: sentences.shift() }]] });
          this.onend?.();
        }, 300);
      }
      stop() {}
      abort() {}
    }
    Object.assign(window, { webkitSpeechRecognition: Stub, SpeechRecognition: Stub });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Essayer sans compte" }).tap();
  await expect(page.getByRole("heading", { name: "Aujourd'hui", exact: true })).toBeVisible();
  await page.goto("/exercises");
  await expect(page.getByRole("list", { name: "Résultats" }).getByRole("listitem").first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: "Aujourd'hui", exact: true }).tap();
  await page.getByRole("button", { name: "Séance libre" }).tap();
  await page.getByRole("searchbox").fill("squat");
  await page.getByRole("list", { name: "Résultats" }).getByRole("button", { name: /^Squat/ }).first().tap();
  await page.getByRole("link", { name: "Mode salle" }).tap();

  await page.getByRole("button", { name: "Dire la série" }).tap();
  await page.getByRole("button", { name: "Activer la dictée" }).tap();
  await expect(page.getByRole("timer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Je repars" })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Dire la série" }).tap();
  await expect(page.getByText("Compris : 3 reps · RPE 9")).toBeVisible();

  await expect
    .poll(async () => {
      const { changes } = (await (await page.request.get("/api/sync/changes")).json()) as Changes;
      return changes.workout_sets.filter((s) => s.load_kg === 72.5 && s.reps === 3 && s.rpe === 9 && s.done_at !== null).length;
    }, { timeout: 15_000 })
    .toBe(1);
  await page.request.post("/api/auth/logout");
});
