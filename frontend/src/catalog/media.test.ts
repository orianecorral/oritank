import { describe, expect, it } from "vitest";
import { exercise } from "./fixtures";
import { isAllowedLinkUrl, isAllowedMediaUrl, licenceLabelKey, safeMedia, schemaFor } from "./media";
import type { CatalogExercise, SchemaMedia } from "./types";

const IMAGE: SchemaMedia = {
  kind: "image",
  provider: "wger",
  url: "https://wger.de/media/exercise-images/1/a.png",
  thumb_url: "https://wger.de/media/exercise-images/1/a.png.400x400_q85.png",
  licence: "CC-BY-SA-4.0",
  licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
  author: "Ann Artist",
  source_url: "https://wger.de/en/exercise/1/view-base",
};
const GIF: SchemaMedia = {
  ...IMAGE,
  provider: "commons",
  url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Squat.gif",
  thumb_url: null,
  licence: "PD",
  licence_url: "https://commons.wikimedia.org/wiki/Help:Public_domain",
  source_url: "https://commons.wikimedia.org/wiki/File:Squat.gif",
};

describe("isAllowedMediaUrl", () => {
  it.each([
    "https://wger.de/media/x.png",
    "https://upload.wikimedia.org/wikipedia/commons/a/ab/X.gif",
  ])("accepts %s", (url) => expect(isAllowedMediaUrl(url)).toBe(true));

  it.each([
    "http://wger.de/media/x.png",
    "https://evil.example/x.png",
    "https://wger.de.evil.example/x.png",
    "https://evil.example/https://wger.de/x.png",
    "https://user@wger.de/x.png",
    "https://user:pw@wger.de/x.png",
    "https://wger.de@evil.example/x.png",
    "https://wger.de:8443/x.png",
    "https://WGER.DE/x.png",
    "https:\\\\wger.de\\x.png",
    "https://commons.wikimedia.org/wiki/File:X.gif",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "//wger.de/x.png",
    "/media/x.png",
    "",
    " https://wger.de/x.png",
    "https://wger.de/x.png\n",
    "https://wger.de/x y.png",
    "https://wger.de/x\ty.png",
    "https://wger.de\\@evil.example/x.png",
    "https://wger.de#@evil.example/x.png",
    "https://wger.de",
    null,
    undefined,
    42,
  ])("rejects %s", (url) => expect(isAllowedMediaUrl(url)).toBe(false));
});

describe("isAllowedLinkUrl", () => {
  it("also allows the Commons file pages and Creative Commons deeds", () => {
    expect(isAllowedLinkUrl("https://commons.wikimedia.org/wiki/File:X.gif")).toBe(true);
    expect(isAllowedLinkUrl("https://creativecommons.org/licenses/by-sa/4.0/")).toBe(true);
    expect(isAllowedLinkUrl("https://wger.de/en/exercise/1/view-base")).toBe(true);
    expect(isAllowedLinkUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedLinkUrl("https://evil.example/")).toBe(false);
  });
});

describe("safeMedia", () => {
  it("keeps good items in order", () => {
    expect(safeMedia([GIF, IMAGE])).toEqual([GIF, IMAGE]);
  });

  it.each<[string, Partial<SchemaMedia> | Record<string, unknown>]>([
    ["off-list url", { url: "https://evil.example/x.png" }],
    ["script thumbnail", { thumb_url: "javascript:alert(1)" }],
    ["script source", { source_url: "javascript:alert(1)" }],
    ["off-list licence link", { licence_url: "https://evil.example/" }],
    ["unknown licence", { licence: "CC-BY-NC-4.0" }],
    ["no author", { author: "  " }],
    ["unknown kind", { kind: "audio" }],
  ])("drops an item with %s", (_, change) => {
    expect(safeMedia([{ ...IMAGE, ...change } as SchemaMedia, GIF])).toEqual([GIF]);
  });

  it("copes with rows cached before media existed", () => {
    expect(safeMedia(undefined)).toEqual([]);
  });
});

describe("schemaFor", () => {
  const parent = exercise("sq", "Squat", { media: [GIF] });
  const own = exercise("bs", "Box squat", { parent_id: "sq", media: [IMAGE] });
  const bare = exercise("ps", "Pause squat", { parent_id: "sq" });
  const orphan = exercise("os", "Orphan", { parent_id: "gone" });
  const lonely = exercise("lo", "Lonely");
  const byId = new Map<string, CatalogExercise>([parent, own, bare, orphan, lonely].map((e) => [e.id, e]));

  it("uses the Exercise's own media first", () => {
    expect(schemaFor(own, byId)).toEqual({ media: [IMAGE], from: null });
  });

  it("falls back to the parent's media for a Variation", () => {
    expect(schemaFor(bare, byId)).toEqual({ media: [GIF], from: parent });
  });

  it("is empty when neither has media", () => {
    expect(schemaFor(orphan, byId)).toEqual({ media: [], from: null });
    expect(schemaFor(lonely, byId)).toEqual({ media: [], from: null });
  });

  it("ignores own media that is all unsafe", () => {
    const tampered = exercise("tp", "Tampered", {
      parent_id: "sq",
      media: [{ ...IMAGE, url: "https://evil.example/x.png" }],
    });
    expect(schemaFor(tampered, byId)).toEqual({ media: [GIF], from: parent });
  });
});

describe("licenceLabelKey", () => {
  it("names the allowed licences and leaves anything else as it is", () => {
    expect(licenceLabelKey("PD")).toBe("sheet.licence.pd");
    expect(licenceLabelKey("CC-BY-NC-4.0")).toBe("CC-BY-NC-4.0");
  });
});
