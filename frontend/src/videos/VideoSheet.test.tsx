import "../test/nodeBlobs";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG, SQUAT } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { STORE, fakeVideos } from "../test/fakeVideos";
import { renderApp } from "../test/render";
import { backend, server } from "../test/server";
import { syncNow } from "../sync/sync";
import { addBlock, liveSets, startWorkout, tickSet } from "../workouts/repo";
import { browserEnv, queueIdle, uploadNow, xhrUpload } from "./queue";
import { attachVideo } from "./repo";

const T0 = Date.UTC(2026, 2, 2, 18);

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
  browserEnv.upload = fakeVideos.uploader; // jsdom's XHR cannot send a Blob's bytes
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:local"), revokeObjectURL: vi.fn() }));
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => {
  browserEnv.upload = xhrUpload;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A Workout with a squat block of two sets ticked 5 minutes apart, opened on its page. */
async function openWorkout() {
  const workout = await startWorkout(localDb, new Date(T0));
  const block = await addBlock(localDb, workout.id, SQUAT.id, new Date(T0));
  const sets = await liveSets(localDb, block.id);
  await tickSet(localDb, sets[0]!.id, "external", new Date(T0 + 60_000));
  await tickSet(localDb, sets[1]!.id, "external", new Date(T0 + 6 * 60_000));
  renderApp(`/workout/${workout.id}`);
  await screen.findByRole("table", { name: "Carnet de Squat" });
  return { workout, sets: await liveSets(localDb, block.id) };
}

const video = (name = "squat.mp4", type = "video/mp4", bytes = 12, at = T0 + 5 * 60_000) =>
  new File([new Uint8Array(bytes)], name, { type, lastModified: at });

async function pick(user: ReturnType<typeof userEvent.setup>, file: File, duration = 90) {
  await user.upload(screen.getByLabelText("Choisir une vidéo (galerie ou fichier)"), file);
  const preview = await screen.findByLabelText("Aperçu de la vidéo choisie");
  Object.defineProperty(preview, "duration", { value: duration, configurable: true });
  fireEvent.loadedMetadata(preview);
  return preview as HTMLVideoElement;
}

const dialog = () => screen.getByRole("dialog");

describe("attaching a Lift Video", () => {
  it("attaches a trimmed clip with its angle and rep calls, then uploads on Upload now", async () => {
    const user = userEvent.setup();
    const { sets } = await openWorkout();
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo à la série 1" }));
    expect(await within(dialog()).findByText(/Filme de côté/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Compris" }));
    await waitFor(() => expect(screen.queryByText(/Filme de côté/)).not.toBeInTheDocument());

    await pick(user, video("squat.mp4", "video/mp4", 12, T0 + 60_000), 45);
    const part = screen.getByRole("listitem", { name: "Partie 1" });
    expect(within(part).getByLabelText("Fin (s)")).toHaveValue("45");
    await user.clear(within(part).getByLabelText("Début (s)"));
    await user.type(within(part).getByLabelText("Début (s)"), "2,5");
    await user.click(within(part).getByRole("button", { name: "Face" }));
    await user.click(within(part).getByRole("button", { name: "Ajouter un appel de rep" }));
    await user.click(within(part).getByRole("button", { name: "Ajouter un appel de rep" }));
    await user.click(within(part).getByRole("button", { name: "Rep 2 : changer l'appel" }));
    await user.type(within(part).getByLabelText("Règle de la rep 2"), "profondeur");
    await user.click(screen.getByRole("button", { name: "Joindre" }));

    const filled = await screen.findByRole("button", { name: "Série 1 : 1 vidéo, la lire" });
    const clip = (await localDb.liftVideos.toArray())[0]!;
    expect(clip).toMatchObject({
      set_id: sets[0]!.id,
      trim_start_s: 2.5,
      trim_end_s: 45,
      angle: "front",
      rep_calls: [
        { rep: 1, call: "rep", rule: null },
        { rep: 2, call: "no_rep", rule: "profondeur" },
      ],
    });
    expect(within(dialog()).getByText("Rep 1 ✓ · Rep 2 ✗ profondeur")).toBeInTheDocument();

    // jsdom says nothing about the connection and has no fine pointer: a phone, wait for Wi-Fi.
    expect(await screen.findByRole("status", { name: /vidéos/ })).toHaveTextContent("1 vidéo attend le Wi-Fi");
    expect(fakeVideos.uploads).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Envoyer maintenant" }));
    await waitFor(() => expect(screen.queryByRole("status", { name: /vidéos/ })).not.toBeInTheDocument());
    expect(fakeVideos.uploads).toEqual([clip.file_id]);
    expect(await localDb.videoBlobs.count()).toBe(0);
    expect(filled).toBeInTheDocument();
  });

  it("suggests the set ticked closest to the filming time", async () => {
    const user = userEvent.setup({ applyAccept: false }); // a .mov the browser gives no type
    const { sets } = await openWorkout();
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo à la série 1" }));
    await pick(user, video("squat.mov", "", 12, T0 + 5 * 60_000));
    expect(screen.getByText(/Suggestion : Squat · série 2/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Utiliser" }));
    expect(screen.queryByText(/Suggestion/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Joindre" }));
    await screen.findByRole("button", { name: "Série 2 : 1 vidéo, la lire" });
    expect(await localDb.videoFiles.toArray()).toEqual([expect.objectContaining({ content_type: "video/quicktime", duration_s: 90 })]);
    expect((await localDb.liftVideos.toArray())[0]).toMatchObject({ set_id: sets[1]!.id, trim_start_s: 0, trim_end_s: 60 });
  });

  it("splits a long recording into parts for different sets", async () => {
    const user = userEvent.setup();
    const { sets } = await openWorkout();
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo à la série 1" }));
    const preview = await pick(user, video(), 100);
    await user.click(screen.getByRole("button", { name: "Ajouter une partie (la minute suivante)" }));
    const second = screen.getByRole("listitem", { name: "Partie 2" });
    expect(within(second).getByLabelText("Début (s)")).toHaveValue("60");
    expect(within(second).getByLabelText("Fin (s)")).toHaveValue("100");
    expect(screen.queryByRole("button", { name: /Ajouter une partie/ })).not.toBeInTheDocument();
    await user.selectOptions(within(second).getByLabelText("Série"), "Squat · série 2");
    preview.currentTime = 70;
    await user.click(within(second).getByRole("button", { name: "Début ici" }));
    expect(within(second).getByLabelText("Début (s)")).toHaveValue("70");
    preview.currentTime = 95;
    await user.click(within(second).getByRole("button", { name: "Fin ici" }));
    await user.click(screen.getByRole("button", { name: "Joindre" }));
    await screen.findByRole("button", { name: "Série 2 : 1 vidéo, la lire" });
    const clips = (await localDb.liftVideos.toArray()).sort((a, b) => a.trim_start_s - b.trim_start_s);
    expect(clips.map((c) => [c.set_id, c.trim_start_s, c.trim_end_s])).toEqual([
      [sets[0]!.id, 0, 60],
      [sets[1]!.id, 70, 95],
    ]);
    expect(new Set(clips.map((c) => c.file_id)).size).toBe(1); // one upload for both
  });

  it("checks the trim: order, 60 s at most, inside the file; a part can be removed", async () => {
    const user = userEvent.setup();
    await openWorkout();
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo à la série 1" }));
    await pick(user, video(), 100);
    const first = screen.getByRole("listitem", { name: "Partie 1" });
    const end = within(first).getByLabelText("Fin (s)");
    const save = screen.getByRole("button", { name: "Joindre" });
    await user.clear(end);
    await user.type(end, "61");
    expect(within(first).getByRole("alert")).toHaveTextContent("Une partie dure au plus 60 s.");
    expect(save).toBeDisabled();
    await user.clear(end);
    expect(within(first).getByRole("alert")).toHaveTextContent("La fin doit venir après le début.");
    await user.type(end, "30");
    expect(within(first).queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ajouter une partie (la minute suivante)" }));
    const second = screen.getByRole("listitem", { name: "Partie 2" });
    await user.clear(within(second).getByLabelText("Fin (s)"));
    await user.type(within(second).getByLabelText("Fin (s)"), "85");
    await user.clear(within(second).getByLabelText("Début (s)"));
    await user.type(within(second).getByLabelText("Début (s)"), "80");
    await user.clear(within(second).getByLabelText("Fin (s)"));
    await user.type(within(second).getByLabelText("Fin (s)"), "120");
    expect(within(second).getByRole("alert")).toHaveTextContent("La fin dépasse la durée de la vidéo.");
    await user.click(within(second).getByRole("button", { name: "Retirer la partie 2" }));
    expect(screen.queryByRole("listitem", { name: "Partie 2" })).not.toBeInTheDocument();
    expect(save).toBeEnabled();
  });

  it("refuses a file that is not an accepted video, or too big", async () => {
    const user = userEvent.setup({ applyAccept: false });
    await openWorkout();
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo à la série 1" }));
    const input = screen.getByLabelText("Choisir une vidéo (galerie ou fichier)");
    await user.upload(input, video("clip.mkv", "video/x-matroska"));
    expect(screen.getByRole("alert")).toHaveTextContent("Ce format n'est pas accepté");
    expect(screen.getByRole("button", { name: "Joindre" })).toBeDisabled();
    await user.upload(input, video("empty.mp4", "video/mp4", 0));
    expect(screen.getByRole("alert")).toHaveTextContent("entre 1 octet et 500 Mo");
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("allows two videos per set: the sheet stops offering a third", async () => {
    const user = userEvent.setup();
    const { sets } = await openWorkout();
    const blob = new Blob([new Uint8Array(4)]);
    await attachVideo(localDb, { blob, contentType: "video/mp4", durationS: 30, recordedAt: null }, [
      { setId: sets[0]!.id, start: 0, end: 10, angle: "side", repCalls: [] },
    ], new Date());
    await user.click(await screen.findByRole("button", { name: "Série 1 : 1 vidéo, la lire" }));
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo" }));
    // A part can't go to a full set: set 1 has room for one more, so the form still allows it.
    await pick(user, video(), 20);
    await user.click(screen.getByRole("button", { name: "Joindre" }));
    await screen.findByRole("button", { name: "Série 1 : 2 vidéos, les lire" });
    expect(within(dialog()).queryByRole("button", { name: "Ajouter une vidéo" })).not.toBeInTheDocument();
    await user.click(within(dialog()).getByRole("button", { name: "Fermer" }));
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo à la série 2" }));
    await pick(user, video(), 20);
    const option = within(screen.getByRole("listitem", { name: "Partie 1" })).getByRole("option", { name: "Squat · série 1" });
    expect(option).toBeDisabled();
  });

  it("edits rep calls, waits for a stream's late length, and survives a re-pick of nothing", async () => {
    const user = userEvent.setup();
    await openWorkout();
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo à la série 1" }));
    await pick(user, video("live.webm", "video/webm", 12, 0), Number.POSITIVE_INFINITY);
    const part = screen.getByRole("listitem", { name: "Partie 1" });
    expect(within(part).getByLabelText("Fin (s)")).toHaveValue("60");
    for (let i = 0; i < 3; i++) await user.click(within(part).getByRole("button", { name: "Ajouter un appel de rep" }));
    await user.type(within(part).getByLabelText("Règle de la rep 3"), "x");
    await user.clear(within(part).getByLabelText("Règle de la rep 3"));
    await user.click(within(part).getByRole("button", { name: "Rep 2 : changer l'appel" }));
    await user.click(within(part).getByRole("button", { name: "Rep 2 : changer l'appel" }));
    await user.click(within(part).getByRole("button", { name: "Retirer la rep 1" }));
    expect(within(part).queryByText("Rep 3")).not.toBeInTheDocument();
    expect(within(part).getByText("Rep 2")).toBeInTheDocument();
    const start = within(part).getByLabelText("Début (s)");
    await user.clear(start);
    await user.type(start, "5,");
    await user.tab();
    expect(start).toHaveValue("5");
    // A trimmed first part keeps its trim when the length arrives late.
    const preview = screen.getByLabelText("Aperçu de la vidéo choisie");
    Object.defineProperty(preview, "duration", { value: 80, configurable: true });
    fireEvent.loadedMetadata(preview);
    expect(within(part).getByLabelText("Fin (s)")).toHaveValue("60");
    fireEvent.change(screen.getByLabelText("Choisir une vidéo (galerie ou fichier)"), { target: { files: [] } });
    await user.click(screen.getByRole("button", { name: "Joindre" }));
    await screen.findByRole("button", { name: "Série 1 : 1 vidéo, la lire" });
    expect((await localDb.liftVideos.toArray())[0]).toMatchObject({
      trim_start_s: 5,
      trim_end_s: 60,
      rep_calls: [
        { rep: 1, call: "rep", rule: null },
        { rep: 2, call: "rep", rule: null },
      ],
    });
    expect((await localDb.videoFiles.toArray())[0]).toMatchObject({ content_type: "video/webm", duration_s: 80 });
  });

  it("works without a preview when the browser cannot make one", async () => {
    const user = userEvent.setup();
    const { sets } = await openWorkout();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: undefined }));
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo à la série 2" }));
    await user.upload(screen.getByLabelText("Choisir une vidéo (galerie ou fichier)"), video());
    expect(screen.queryByLabelText("Aperçu de la vidéo choisie")).not.toBeInTheDocument();
    const part = screen.getByRole("listitem", { name: "Partie 1" });
    await user.click(within(part).getByRole("button", { name: "Début ici" }));
    expect(within(part).getByLabelText("Début (s)")).toHaveValue("0");
    await user.click(screen.getByRole("button", { name: "Joindre" }));
    await screen.findByRole("button", { name: "Série 2 : 1 vidéo, la lire" });
    expect((await localDb.liftVideos.toArray())[0]).toMatchObject({ set_id: sets[1]!.id, trim_end_s: 60 });
    expect(await screen.findByText("Cette vidéo n'est pas encore envoyée.")).toBeInTheDocument();
  });

  it("says so when the phone cannot store the video", async () => {
    const user = userEvent.setup();
    await openWorkout();
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo à la série 1" }));
    await pick(user, video(), 20);
    vi.spyOn(localDb.videoFiles, "add").mockRejectedValue(new Error("QuotaExceededError"));
    await user.click(screen.getByRole("button", { name: "Joindre" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("espace plein");
    expect(await localDb.liftVideos.count()).toBe(0);
  });

  it("says so when the set filled up meanwhile", async () => {
    const user = userEvent.setup();
    const { sets } = await openWorkout();
    await user.click(screen.getByRole("button", { name: "Ajouter une vidéo à la série 1" }));
    await pick(user, video(), 20);
    const blob = new Blob([new Uint8Array(4)]);
    for (let i = 0; i < 2; i++) {
      await attachVideo(localDb, { blob, contentType: "video/mp4", durationS: 30, recordedAt: null }, [
        { setId: sets[0]!.id, start: 0, end: 10, angle: "side", repCalls: [] },
      ], new Date());
    }
    await user.click(screen.getByRole("button", { name: "Joindre" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Une série a au plus deux vidéos.");
  });
});

describe("playing and deleting", () => {
  async function uploadedClip(setId: string) {
    const blob = new Blob([new Uint8Array(4)]);
    const { clips } = await attachVideo(localDb, { blob, contentType: "video/mp4", durationS: 30, recordedAt: null }, [
      { setId, start: 3, end: 12, angle: "back", repCalls: [] },
    ], new Date());
    await syncNow(localDb);
    await uploadNow(localDb); // joins a run the app may have started
    await queueIdle(localDb);
    return clips[0]!;
  }

  it("plays an uploaded clip from its signed link, stops at the end and refetches an expired link", async () => {
    const user = userEvent.setup();
    const workout = await startWorkout(localDb, new Date(T0));
    const block = await addBlock(localDb, workout.id, SQUAT.id, new Date(T0), { sets: 1 });
    const [set] = await liveSets(localDb, block.id);
    await uploadedClip(set!.id);
    renderApp(`/workout/${workout.id}`);
    await user.click(await screen.findByRole("button", { name: "Série 1 : 1 vidéo, la lire" }));
    const player = (await screen.findByLabelText("Lecture de la vidéo")) as HTMLVideoElement;
    expect(player.getAttribute("src")).toMatch(new RegExp(`^${STORE}/get/.+\\?n=1#t=3,12$`));
    expect(within(dialog()).getByRole("button", { name: "Dos" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.loadedMetadata(player);
    expect(player.currentTime).toBe(3);
    player.currentTime = 5;
    fireEvent.play(player); // inside the clip: plays on from there
    expect(player.currentTime).toBe(5);
    fireEvent.timeUpdate(player); // paused, before the end: nothing to stop
    expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
    player.currentTime = 0;
    fireEvent.play(player);
    expect(player.currentTime).toBe(3);
    Object.defineProperty(player, "paused", { value: false, configurable: true });
    player.currentTime = 12.1;
    fireEvent.timeUpdate(player);
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();

    fireEvent.error(player);
    const fresh = await waitFor(() => {
      const el = screen.getByLabelText("Lecture de la vidéo");
      expect(el.getAttribute("src")).toContain("?n=2");
      return el;
    });
    fireEvent.error(fresh);
    fireEvent.error(fresh); // a link refused right after the refetch is not refetched again
    await new Promise((go) => setTimeout(go, 50));
    expect(fakeVideos.views).toBeLessThanOrEqual(3);
  });

  it("plays a clip waiting for its upload from the phone's copy", async () => {
    const user = userEvent.setup();
    const { sets } = await openWorkout();
    await attachVideo(localDb, { blob: new Blob([new Uint8Array(4)]), contentType: "video/mp4", durationS: 30, recordedAt: null }, [
      { setId: sets[0]!.id, start: 1, end: 9, angle: "side", repCalls: [] },
    ], new Date());
    await user.click(await screen.findByRole("button", { name: "Série 1 : 1 vidéo, la lire" }));
    const player = await screen.findByLabelText("Lecture de la vidéo");
    expect(player).toHaveAttribute("src", "blob:local#t=1,9");
    fireEvent.error(player); // a local copy is never refetched
    expect(fakeVideos.views).toBe(0);
  });

  it("explains a clip uploaded from another device that is not there yet, and offline", async () => {
    const user = userEvent.setup();
    const { sets } = await openWorkout();
    await attachVideo(localDb, { blob: new Blob([new Uint8Array(4)]), contentType: "video/mp4", durationS: 30, recordedAt: null }, [
      { setId: sets[0]!.id, start: 1, end: 9, angle: "side", repCalls: [] },
    ], new Date());
    await syncNow(localDb);
    await localDb.videoBlobs.clear(); // as on a device that did not film it
    await user.click(await screen.findByRole("button", { name: "Série 1 : 1 vidéo, la lire" }));
    expect(await screen.findByText("Cette vidéo n'est pas encore envoyée.")).toBeInTheDocument();
    await user.click(within(dialog()).getByRole("button", { name: "Fermer" }));
    const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await user.click(screen.getByRole("button", { name: "Série 1 : 1 vidéo, la lire" }));
    expect(await screen.findByText("La vidéo se lit une fois en ligne.")).toBeInTheDocument();
    offline.mockRestore();
    window.dispatchEvent(new Event("online")); // React Query's online state is global
  });

  it("says so when the link cannot be had", async () => {
    const user = userEvent.setup();
    const { sets } = await openWorkout();
    await uploadedClip(sets[0]!.id);
    server.use(http.get("*/api/lift-videos/:id/view", () => HttpResponse.json({ detail: "x" }, { status: 503 })));
    await user.click(await screen.findByRole("button", { name: "Série 1 : 1 vidéo, la lire" }));
    expect(await screen.findByText("La vidéo n'a pas pu être chargée.")).toBeInTheDocument();
  });

  it("changes a clip's angle, chooses which clip plays, and deletes them", async () => {
    const user = userEvent.setup();
    const { sets } = await openWorkout();
    const blob = new Blob([new Uint8Array(4)]);
    for (const start of [0, 10]) {
      await attachVideo(localDb, { blob, contentType: "video/mp4", durationS: 30, recordedAt: null }, [
        { setId: sets[0]!.id, start, end: start + 5, angle: "side", repCalls: [] },
      ], new Date(T0 + start * 1000));
    }
    await user.click(await screen.findByRole("button", { name: "Série 1 : 2 vidéos, les lire" }));
    const list = screen.getByRole("list", { name: "Vidéos de la série" });
    await user.click(within(list).getByRole("button", { name: "Vidéo 2 · 0:10.0 → 0:15.0" }));
    expect(await screen.findByLabelText("Lecture de la vidéo")).toHaveAttribute("src", "blob:local#t=10,15");
    const angles = within(list).getByRole("group", { name: "Angle de la vidéo 2" });
    await user.click(within(angles).getByRole("button", { name: "Autre" }));
    await waitFor(async () => expect((await localDb.liftVideos.toArray()).map((c) => c.angle).sort()).toEqual(["other", "side"]));
    const items = within(list).getAllByRole("listitem");
    await user.click(within(items[0]!).getByRole("button", { name: "Supprimer" }));
    await user.click(within(items[0]!).getByRole("button", { name: "Confirmer la suppression" }));
    await screen.findByRole("button", { name: "Série 1 : 1 vidéo, la lire" });
    expect(await screen.findByLabelText("Lecture de la vidéo")).toHaveAttribute("src", "blob:local#t=10,15");
    await user.click(within(dialog()).getByRole("button", { name: "Ajouter une vidéo" }));
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.getByRole("list", { name: "Vidéos de la série" })).toBeInTheDocument();
  });

  it("deleting a set deletes its videos", async () => {
    const user = userEvent.setup();
    const { sets } = await openWorkout();
    await attachVideo(localDb, { blob: new Blob([new Uint8Array(4)]), contentType: "video/mp4", durationS: 30, recordedAt: null }, [
      { setId: sets[0]!.id, start: 0, end: 5, angle: "side", repCalls: [] },
    ], new Date());
    await user.click(await screen.findByRole("button", { name: "Supprimer la série 1" }));
    await waitFor(async () => expect((await localDb.liftVideos.toArray())[0]?.deleted_at).not.toBeNull());
    expect(await localDb.videoBlobs.count()).toBe(0);
  });
});
