import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localDb } from "../db/local";
import { clockKey, useEmomClock } from "./useEmomClock";

const T0 = Date.UTC(2026, 2, 2, 18);
let beeps: number;
let locks: { released: boolean }[];

function installFakes({ wakeLock = true } = {}) {
  beeps = 0;
  locks = [];
  class FakeContext {
    state = "running";
    currentTime = 0;
    destination = {};
    resume = () => Promise.resolve();
    createGain() {
      return { gain: { value: 1 }, connect: (d: unknown) => d };
    }
    createOscillator() {
      return {
        frequency: { value: 0 },
        connect: (g: { connect: (d: unknown) => unknown }) => g,
        start: () => {
          beeps += 1;
        },
        stop: () => undefined,
      };
    }
  }
  vi.stubGlobal("AudioContext", FakeContext);
  const request = () => {
    const lock = { released: false, release: () => ((lock.released = true), Promise.resolve()) };
    locks.push(lock);
    return Promise.resolve(lock);
  };
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: wakeLock ? { request } : undefined });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(T0);
  installFakes();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: undefined });
});

const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe("useEmomClock", () => {
  it("keeps time, beeps at the start and at each minute, and once at the end", async () => {
    const { result } = renderHook(() => useEmomClock("g1", 3));
    expect(result.current.view).toMatchObject({ started: false, minute: 1 });
    act(() => result.current.start());
    expect(beeps).toBe(1);
    advance(59_000);
    expect(result.current.view).toMatchObject({ running: true, minute: 1, secondsLeft: 1 });
    advance(1_000);
    expect(result.current.view.minute).toBe(2);
    expect(beeps).toBe(2);
    advance(60_000);
    expect(beeps).toBe(3);
    advance(60_000);
    expect(result.current.view).toMatchObject({ finished: true, running: false, minute: 3 });
    expect(beeps).toBe(4);
    advance(120_000);
    expect(beeps).toBe(4);
  });

  it("pauses and resumes exactly, without beeping while paused", () => {
    const { result } = renderHook(() => useEmomClock("g2", 10));
    act(() => result.current.start());
    advance(30_000);
    act(() => result.current.pause());
    advance(300_000);
    expect(result.current.view).toMatchObject({ running: false, minute: 1, secondsLeft: 30 });
    expect(beeps).toBe(1);
    act(() => result.current.resume());
    advance(29_750);
    expect(result.current.view).toMatchObject({ minute: 1, secondsLeft: 1 });
    advance(250);
    expect(result.current.view).toMatchObject({ minute: 2, secondsLeft: 60 });
    expect(beeps).toBe(2);
  });

  it("holds the screen on while running and lets it go when paused or finished", async () => {
    const { result, unmount } = renderHook(() => useEmomClock("g3", 1));
    act(() => result.current.start());
    await act(async () => undefined);
    expect(locks).toHaveLength(1);
    act(() => result.current.pause());
    await act(async () => undefined);
    expect(locks[0]!.released).toBe(true);
    act(() => result.current.resume());
    await act(async () => undefined);
    expect(locks).toHaveLength(2);
    // Hidden then shown again: the lock is taken again.
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(locks).toHaveLength(3);
    advance(60_000);
    await act(async () => undefined);
    expect(locks.every((l) => l.released)).toBe(true);
    unmount();
  });

  it("runs without a Wake Lock or Web Audio", () => {
    vi.unstubAllGlobals();
    vi.stubGlobal("AudioContext", undefined);
    installFakes({ wakeLock: false });
    vi.stubGlobal("AudioContext", undefined);
    const { result } = renderHook(() => useEmomClock("g4", 2));
    act(() => result.current.start());
    advance(60_000);
    expect(result.current.view.minute).toBe(2);
    expect(beeps).toBe(0);
  });

  it("keeps the clock across a reload, on this device only", async () => {
    const first = renderHook(() => useEmomClock("g5", 10));
    act(() => first.result.current.start());
    advance(90_000);
    act(() => first.result.current.pause());
    await vi.waitFor(async () => expect((await localDb.meta.get(clockKey("g5")))?.value).toMatchObject({ pausedAt: T0 + 90_000 }));
    first.unmount();
    expect(await localDb.outbox.count()).toBe(0);

    const again = renderHook(() => useEmomClock("g5", 10));
    await vi.waitFor(() => expect(again.result.current.view).toMatchObject({ started: true, minute: 2, secondsLeft: 30 }));
    expect(beeps).toBe(2); // start + minute 2; reloading adds none
  });
  it("still runs when this device's storage fails", async () => {
    vi.spyOn(localDb.meta, "get").mockRejectedValueOnce(new Error("quota"));
    vi.spyOn(localDb.meta, "put").mockRejectedValue(new Error("quota"));
    const { result } = renderHook(() => useEmomClock("g6", 3));
    await act(async () => undefined);
    act(() => result.current.start());
    await act(async () => undefined);
    advance(60_000);
    expect(result.current.view).toMatchObject({ running: true, minute: 2 });
    vi.restoreAllMocks();
  });

  it("does not take the lock while hidden, and gives back one granted after it stopped", async () => {
    type Lock = { released: boolean; release: () => Promise<void> };
    const late: Lock = { released: false, release: () => ((late.released = true), Promise.reject(new Error("gone"))) };
    let grant: (lock: Lock) => void = () => undefined;
    const request = vi.fn(() => new Promise<Lock>((resolve) => (grant = resolve)));
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
    const { result, unmount } = renderHook(() => useEmomClock("g7", 5));
    act(() => result.current.start());
    expect(request).toHaveBeenCalledOnce();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(request).toHaveBeenCalledOnce();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    unmount();
    // Granted only after the clock went away: released at once (a failing release is ignored).
    await act(async () => grant(late));
    expect(late.released).toBe(true);
  });

  it("swaps a re-taken lock for the old one, ignoring a release that fails", async () => {
    const held: { released: boolean }[] = [];
    const request = () => {
      const lock = { released: false, release: () => ((lock.released = true), Promise.reject(new Error("gone"))) };
      held.push(lock);
      return Promise.resolve(lock);
    };
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
    const { result, unmount } = renderHook(() => useEmomClock("g8", 5));
    act(() => result.current.start());
    await act(async () => undefined);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(held).toHaveLength(2);
    expect(held[0]!.released).toBe(true);
    unmount();
    await act(async () => undefined);
    expect(held[1]!.released).toBe(true);
  });
});
