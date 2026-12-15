import { describe, expect, it, vi } from "vitest";
import { createBeeper, requestWakeLock } from "./device";

function fakeAudio(state: AudioContextState = "running") {
  const started: number[] = [];
  const resume = vi.fn(() => Promise.resolve());
  class FakeContext {
    state = state;
    currentTime = 3;
    destination = {};
    resume = resume;
    createGain() {
      return { gain: { value: 1 }, connect: (d: unknown) => d };
    }
    createOscillator() {
      return {
        frequency: { value: 0 },
        connect: (g: { connect: (d: unknown) => unknown }) => g,
        start: (t: number) => started.push(t),
        stop: () => undefined,
      };
    }
  }
  return { Ctor: FakeContext as unknown as typeof AudioContext, started, resume };
}

describe("the beeper", () => {
  it("plays a tone through Web Audio, creating the context once", () => {
    const audio = fakeAudio();
    const beeper = createBeeper({ AudioContext: audio.Ctor });
    beeper.unlock();
    beeper.beep();
    beeper.beep();
    expect(audio.started).toEqual([3, 3]);
    expect(audio.resume).not.toHaveBeenCalled();
  });

  it("resumes a suspended context, and uses the webkit prefix", () => {
    const audio = fakeAudio("suspended");
    createBeeper({ webkitAudioContext: audio.Ctor }).unlock();
    expect(audio.resume).toHaveBeenCalled();
  });

  it("stays quiet when a suspended context will not resume", async () => {
    const audio = fakeAudio("suspended");
    audio.resume.mockImplementation(() => Promise.reject(new Error("no gesture")));
    const beeper = createBeeper({ AudioContext: audio.Ctor });
    expect(() => beeper.unlock()).not.toThrow();
    await Promise.resolve(); // the refusal is swallowed, not left unhandled
    expect(audio.resume).toHaveBeenCalled();
  });

  it("is silent without Web Audio, or when it throws", () => {
    expect(() => createBeeper({}).beep()).not.toThrow();
    const Broken = class {
      constructor() {
        throw new Error("no audio");
      }
    } as unknown as typeof AudioContext;
    expect(() => createBeeper({ AudioContext: Broken }).beep()).not.toThrow();
    const audio = fakeAudio();
    const beeper = createBeeper({ AudioContext: audio.Ctor });
    (audio.Ctor.prototype as unknown as { createOscillator: () => never }).createOscillator = () => {
      throw new Error("closed");
    };
    expect(() => beeper.beep()).not.toThrow();
  });
});

describe("the Wake Lock", () => {
  it("requests the screen lock", async () => {
    const sentinel = { release: vi.fn(() => Promise.resolve()) };
    const request = vi.fn(() => Promise.resolve(sentinel));
    expect(await requestWakeLock({ wakeLock: { request } })).toBe(sentinel);
    expect(request).toHaveBeenCalledWith("screen");
  });

  it("is null where unsupported or refused", async () => {
    expect(await requestWakeLock({})).toBeNull();
    expect(await requestWakeLock({ wakeLock: { request: () => Promise.reject(new Error("denied")) } })).toBeNull();
  });
});
