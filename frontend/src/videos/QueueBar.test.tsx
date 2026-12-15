import "../test/nodeBlobs";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CATALOG, SQUAT } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { fakeVideos } from "../test/fakeVideos";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addBlock, liveSets, startWorkout } from "../workouts/repo";
import { type Uploader, browserEnv, xhrUpload } from "./queue";
import { attachVideo } from "./repo";

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});
afterEach(() => {
  browserEnv.upload = xhrUpload;
});

async function queued() {
  const workout = await startWorkout(localDb, new Date());
  const block = await addBlock(localDb, workout.id, SQUAT.id, new Date(), { sets: 1 });
  const [set] = await liveSets(localDb, block.id);
  return attachVideo(localDb, { blob: new Blob([new Uint8Array(4)]), contentType: "video/mp4", durationS: 10, recordedAt: null }, [
    { setId: set!.id, start: 0, end: 5, angle: "side", repCalls: [] },
  ], new Date());
}

describe("the video queue bar", () => {
  it("shows nothing while no video waits", async () => {
    renderApp("/workout");
    await screen.findByRole("button", { name: "Tout est synchronisé" });
    expect(screen.queryByRole("status", { name: /vidéos/ })).not.toBeInTheDocument();
  });

  it("says a failed upload will be retried, and shows 'uploading n/m' with its progress", async () => {
    const { file } = await queued();
    const entry = (await localDb.videoBlobs.get(file.id))!;
    await localDb.videoBlobs.put({ ...entry, attempts: 1, next_at: new Date(Date.now() + 60_000).toISOString() });
    let release!: () => void;
    const gate = new Promise<void>((go) => (release = go));
    browserEnv.upload = (async (signed, blob, onProgress) => {
      onProgress(0.5);
      await gate;
      await fakeVideos.uploader(signed, blob, () => {});
    }) as Uploader;
    renderApp("/workout");
    expect(await screen.findByRole("status", { name: /vidéos/ })).toHaveTextContent("1 vidéo en attente, nouvel essai bientôt");
    await userEvent.click(screen.getByRole("button", { name: "Envoyer maintenant" }));
    await waitFor(() => expect(screen.getByRole("status", { name: /vidéos/ })).toHaveTextContent("Envoi des vidéos 1/1 · 50 %"));
    expect(screen.queryByRole("button", { name: "Envoyer maintenant" })).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(screen.queryByRole("status", { name: /vidéos/ })).not.toBeInTheDocument());
    expect(fakeVideos.uploads).toEqual([file.id]);
  });
});
