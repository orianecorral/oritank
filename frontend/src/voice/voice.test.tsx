import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG, SQUAT, WEIGHTED_PULL } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addBlock, liveSets, startWorkout, updateSet } from "../workouts/repo";
import { GIVE_UP_MS, listen, type Recognition, VOICE_KEY } from "./recogniser";
import { changesOf } from "./useVoice";

/** A recogniser the test speaks through. */
class FakeRecognition implements Recognition {
  static all: FakeRecognition[] = [];
  static get last() {
    return FakeRecognition.all.at(-1)!;
  }
  lang = "";
  continuous = true;
  interimResults = false;
  maxAlternatives = 1;
  onresult: Recognition["onresult"] = null;
  onerror: Recognition["onerror"] = null;
  onend: Recognition["onend"] = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn();
  constructor() {
    FakeRecognition.all.push(this);
  }
  hear(...pieces: string[][]) {
    const results = pieces.map((p) => p.map((transcript) => ({ transcript })));
    act(() => this.onresult?.({ results }));
  }
  say(...readings: string[]) {
    this.hear(readings);
    act(() => this.onend?.());
  }
  fail(error: string) {
    act(() => {
      this.onerror?.({ error });
      this.onend?.();
    });
  }
}

beforeEach(async () => {
  FakeRecognition.all = [];
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function gym(id = SQUAT.id, allowed = true) {
  if (allowed) await localDb.meta.put({ key: VOICE_KEY, value: true });
  const workout = await startWorkout(localDb, new Date());
  const block = await addBlock(localDb, workout.id, id, new Date());
  renderApp(`/workout/${workout.id}/gym`);
  const user = userEvent.setup();
  const mic = () => screen.findByRole("button", { name: "Dire la série" });
  await waitFor(async () => expect(await mic()).toBeEnabled());
  const first = async () => (await liveSets(localDb, block.id))[0]!;
  return { user, mic, first, block };
}
const settle = () => new Promise((r) => setTimeout(r, 450));

describe("dictating a set", () => {
  it("asks before the first word leaves the phone, and remembers the answer", async () => {
    const { user, mic, first } = await gym(SQUAT.id, false);
    await user.click(await mic());
    expect(screen.getByRole("dialog", { name: "Dicter tes séries" })).toHaveTextContent("Google");
    await user.click(screen.getByRole("button", { name: "Non merci" }));
    expect(FakeRecognition.all).toHaveLength(0);

    await user.click(await mic());
    await user.click(screen.getByRole("button", { name: "Activer la dictée" }));
    expect(FakeRecognition.last).toMatchObject({ lang: "fr-FR", continuous: false, interimResults: true });
    expect((await localDb.meta.get(VOICE_KEY))?.value).toBe(true);
    FakeRecognition.last.say("80 kilos 5 reps");
    await waitFor(async () => expect(await first()).toMatchObject({ load_kg: 80, reps: 5 }));
  });

  it("writes what it understood in full view, over a number typed before, and takes it back", async () => {
    const { user, mic, first } = await gym();
    await user.click(screen.getByRole("button", { name: "Une rep de plus" }));
    await waitFor(async () => expect((await first()).reps).toBe(1));
    await user.click(await mic());
    FakeRecognition.last.hear(["80 kilos"]);
    expect(screen.getByRole("status")).toHaveTextContent("80 kilos");
    FakeRecognition.last.say("80 kilos sain que rep", "82,5 kilos 5 reps RPE 8");
    expect(await screen.findByText("Compris : 82,5 kg · 5 reps · RPE 8")).toBeInTheDocument();
    expect(screen.getByLabelText("Charge")).toHaveValue("82,5");
    expect(screen.getByLabelText("Reps")).toHaveValue("5");
    expect((await first()).done_at).toBeNull();

    await user.click(screen.getByRole("button", { name: "Effacer" }));
    await waitFor(async () => expect(await first()).toMatchObject({ load_kg: null, reps: 1, rpe: null }));
    await waitFor(() => expect(screen.getByLabelText("Reps")).toHaveValue("1"));
  });

  it("ticks the set, then says how it went and leaves the rest", async () => {
    const { user, mic, first } = await gym(WEIGHTED_PULL.id);
    await settle();
    await user.click(await mic());
    FakeRecognition.last.say("plus 25 kilos 5 reps c'est fait");
    expect(await screen.findByRole("timer")).toBeInTheDocument();
    expect(await first()).toMatchObject({ load_kg: 25, reps: 5, done_at: expect.any(String) as string });

    await user.click(await mic());
    FakeRecognition.last.say("4 RPE 9");
    await waitFor(async () => expect(await first()).toMatchObject({ reps: 4, rpe: 9 }));
    await user.click(await mic());
    FakeRecognition.last.say("je repars");
    expect(await screen.findByText("Série 2 sur 3")).toBeInTheDocument();
  });

  it("adds to the load on screen", async () => {
    const { user, mic, first, block } = await gym();
    await updateSet(localDb, (await liveSets(localDb, block.id))[0]!.id, { load_kg: 60 }, new Date());
    await user.click(screen.getByRole("button", { name: "Plus lourd" })); // from an empty screen: 2.5
    await waitFor(async () => expect((await first()).load_kg).toBe(2.5));
    await user.click(await mic());
    FakeRecognition.last.say("plus 5 kilos");
    await waitFor(async () => expect((await first()).load_kg).toBe(7.5));
  });

  it.each([
    ["no-speech", "Je n'ai rien entendu"],
    ["not-allowed", "Le micro est bloqué"],
    ["network", "La dictée a besoin d'internet"],
    ["bad-grammar", "La dictée n'a pas marché"],
  ])("explains %s and writes nothing", async (error, message) => {
    const { user, mic, first } = await gym();
    await user.click(await mic());
    FakeRecognition.last.fail(error);
    expect(await screen.findByText(new RegExp(message))).toBeInTheDocument();
    expect(await first()).toMatchObject({ load_kg: null, reps: null });
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    expect(screen.queryByText(new RegExp(message))).not.toBeInTheDocument();
  });

  it("says what it did not understand, and stops on a second tap", async () => {
    const { user, mic } = await gym();
    await user.click(await mic());
    FakeRecognition.last.hear(["bonjour"]);
    await user.click(screen.getByRole("button", { name: "Arrêter l'écoute" }));
    expect(await screen.findByText("Pas compris : « bonjour »")).toBeInTheDocument();
  });

  it("drops a sentence begun for another set", async () => {
    const { user, mic, first } = await gym();
    await user.click(await mic());
    const begun = FakeRecognition.last;
    await user.click(screen.getByRole("button", { name: "Série suivante" }));
    expect(await screen.findByText("Série 2 sur 3")).toBeInTheDocument();
    expect(begun.abort).toHaveBeenCalled();
    begun.say("80 kilos 5 reps");
    await settle();
    expect(await first()).toMatchObject({ load_kg: null });
    expect(screen.getByLabelText("Charge")).toHaveValue("—");
  });

  it("shows no microphone where the browser has none", async () => {
    vi.unstubAllGlobals();
    const workout = await startWorkout(localDb, new Date());
    await addBlock(localDb, workout.id, SQUAT.id, new Date());
    renderApp(`/workout/${workout.id}/gym`);
    expect(await screen.findByRole("button", { name: "Série faite" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dire la série" })).not.toBeInTheDocument();
  });

  it("can be turned off in Settings", async () => {
    await localDb.meta.put({ key: VOICE_KEY, value: true });
    renderApp("/settings");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Désactiver la dictée" }));
    expect(await screen.findByText(/Désactivée\. Touche le micro/)).toBeInTheDocument();
    await waitFor(async () => expect((await localDb.meta.get(VOICE_KEY))?.value).toBe(false));
  });
});

describe("the recogniser", () => {
  const Ctor = FakeRecognition as unknown as new () => Recognition;

  it("joins a sentence heard in pieces", () => {
    const onEnd = vi.fn();
    listen("en", { onHearing: () => undefined, onEnd }, { SpeechRecognition: Ctor });
    expect(FakeRecognition.last.lang).toBe("en-GB");
    FakeRecognition.last.hear(["80 kilos"], ["5 reps", "5 wraps"]);
    FakeRecognition.last.onend?.();
    FakeRecognition.last.onend?.();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ readings: ["80 kilos 5 reps", "80 kilos 5 wraps"] });
  });

  it("gives up on a phone that never stops, and fails quietly without a recogniser", async () => {
    vi.useFakeTimers();
    const onEnd = vi.fn();
    listen("fr", { onHearing: () => undefined, onEnd }, { SpeechRecognition: Ctor });
    vi.advanceTimersByTime(GIVE_UP_MS);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ error: "silence" });
    const missing = vi.fn();
    listen("fr", { onHearing: () => undefined, onEnd: missing }, {});
    await Promise.resolve();
    expect(missing).toHaveBeenCalledExactlyOnceWith({ error: "failed" });
  });
});

it("never goes under zero", () => {
  expect(changesOf({ loadBy: -5 }, 2.5)).toEqual({ load_kg: 0 });
  expect(changesOf({ loadBy: 5 }, null)).toEqual({ load_kg: 5 });
});
