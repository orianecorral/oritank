import { describe, expect, it } from "vitest";
import type { WorkoutSet } from "../workouts/types";
import {
  MAX_CLIP_S,
  backoffMs,
  canUploadNow,
  firstPart,
  formatClock,
  nextPart,
  suggestSet,
  trimError,
  videoType,
} from "./logic";

describe("videoType", () => {
  it("takes the allowed declared types", () => {
    expect(videoType({ type: "video/mp4", name: "a" })).toBe("video/mp4");
    expect(videoType({ type: "video/QuickTime", name: "a" })).toBe("video/quicktime");
    expect(videoType({ type: "video/webm;codecs=vp9", name: "a" })).toBe("video/webm");
  });

  it("refuses other declared types", () => {
    expect(videoType({ type: "video/x-matroska", name: "a.mkv" })).toBeNull();
    expect(videoType({ type: "image/png", name: "a.mp4" })).toBeNull();
  });

  it("falls back on the extension when the browser does not say", () => {
    expect(videoType({ type: "", name: "IMG_0001.MOV" })).toBe("video/quicktime");
    expect(videoType({ type: "application/octet-stream", name: "clip.m4v" })).toBe("video/mp4");
    expect(videoType({ type: "", name: "clip.webm" })).toBe("video/webm");
    expect(videoType({ type: "", name: "clip.avi" })).toBeNull();
    expect(videoType({ type: "", name: "noextension" })).toBeNull();
  });
});

const set = (id: string, done_at: string | null) => ({ id, done_at }) as WorkoutSet;

describe("suggestSet", () => {
  const sets = [
    set("a", "2026-03-02T18:00:00.000Z"),
    set("b", null),
    set("c", "2026-03-02T18:05:00.000Z"),
    set("d", "2026-03-02T18:10:00.000Z"),
  ];

  it("picks the ticked set closest to the recording time", () => {
    expect(suggestSet(sets, "2026-03-02T18:06:00.000Z")?.id).toBe("c");
    expect(suggestSet(sets, "2026-03-02T17:00:00.000Z")?.id).toBe("a");
    expect(suggestSet(sets, "2026-03-02T19:00:00.000Z")?.id).toBe("d");
  });

  it("suggests nothing without a time or a ticked set", () => {
    expect(suggestSet(sets, null)).toBeNull();
    expect(suggestSet([set("b", null)], "2026-03-02T18:00:00.000Z")).toBeNull();
  });
});

describe("trimming", () => {
  it("starts with the whole file, or its first minute", () => {
    expect(firstPart(12.34)).toEqual({ start: 0, end: 12.3 });
    expect(firstPart(150)).toEqual({ start: 0, end: MAX_CLIP_S });
    expect(firstPart(null)).toEqual({ start: 0, end: MAX_CLIP_S });
  });

  it("offers the next minute until the end of the file", () => {
    expect(nextPart({ start: 0, end: 60 }, 150)).toEqual({ start: 60, end: 120 });
    expect(nextPart({ start: 60, end: 120 }, 150)).toEqual({ start: 120, end: 150 });
    expect(nextPart({ start: 120, end: 150 }, 150)).toBeNull();
    expect(nextPart({ start: 0, end: 60 }, null)).toEqual({ start: 60, end: 120 });
  });

  it("checks each part", () => {
    expect(trimError({ start: 0, end: 60 }, 90)).toBeNull();
    expect(trimError({ start: 5, end: 5 }, 90)).toBe("order");
    expect(trimError({ start: -1, end: 5 }, 90)).toBe("order");
    expect(trimError({ start: Number.NaN, end: 5 }, 90)).toBe("order");
    expect(trimError({ start: 0, end: 60.1 }, 90)).toBe("tooLong");
    expect(trimError({ start: 40, end: 91 }, 90)).toBe("afterEnd");
    expect(trimError({ start: 40, end: 90.4 }, 90)).toBeNull();
    expect(trimError({ start: 40, end: 99 }, null)).toBeNull();
  });

  it("formats a trim time", () => {
    expect(formatClock(0)).toBe("0:00.0");
    expect(formatClock(65.34)).toBe("1:05.3");
    expect(formatClock(59.96)).toBe("1:00.0");
  });
});

describe("canUploadNow", () => {
  it("uploads on Wi-Fi or a cable", () => {
    for (const type of ["wifi", "ethernet", "wimax"]) expect(canUploadNow({ type }, false, false)).toBe(true);
  });

  it("never uploads on mobile data or without a network, unless told to", () => {
    for (const type of ["cellular", "bluetooth", "none"]) {
      expect(canUploadNow({ type }, false, true)).toBe(false);
      expect(canUploadNow({ type }, true, false)).toBe(true);
    }
  });

  it("guesses from the pointer when the browser does not say", () => {
    for (const connection of [undefined, {}, { type: "unknown" }, { type: "other" }]) {
      expect(canUploadNow(connection, false, true)).toBe(true);
      expect(canUploadNow(connection, false, false)).toBe(false);
    }
  });
});

describe("backoffMs", () => {
  it("doubles from 30 s up to an hour", () => {
    expect(backoffMs(0)).toBe(30_000);
    expect(backoffMs(1)).toBe(30_000);
    expect(backoffMs(2)).toBe(60_000);
    expect(backoffMs(3)).toBe(120_000);
    expect(backoffMs(20)).toBe(3_600_000);
  });
});
