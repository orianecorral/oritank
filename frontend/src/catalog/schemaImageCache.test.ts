import { describe, expect, it } from "vitest";
import { SCHEMA_IMAGE_CACHE, isSchemaImage } from "./schemaImageCache";

const at = (href: string, destination: string) => ({
  url: new URL(href),
  request: { destination } as Request,
});

describe("Schema image cache (service worker)", () => {
  it.each([
    "https://wger.de/media/exercise-images/475/a.jpg.400x400_q85.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/5/58/Muscle-up.gif",
  ])("caches images from %s", (href) => expect(isSchemaImage(at(href, "image"))).toBe(true));

  it.each([
    ["https://wger.de/media/exercise-video/475/v.mp4", "video"],
    ["https://wger.de/media/exercise-images/1/a.png", ""],
    ["http://wger.de/media/exercise-images/1/a.png", "image"],
    ["https://evil.example/a.png", "image"],
    ["https://wger.de.evil.example/a.png", "image"],
    ["https://commons.wikimedia.org/wiki/File:X.gif", "image"],
    ["https://oritank.example/api/catalog", "image"],
  ])("leaves %s (%s) alone", (href, destination) =>
    expect(isSchemaImage(at(href, destination))).toBe(false),
  );

  it("is cache-first and bounded", () => {
    expect(SCHEMA_IMAGE_CACHE.handler).toBe("CacheFirst");
    const { expiration, cacheableResponse } = SCHEMA_IMAGE_CACHE.options;
    expect(expiration.maxEntries).toBeLessThanOrEqual(60);
    expect(expiration.maxAgeSeconds).toBeLessThanOrEqual(60 * 60 * 24 * 60);
    expect(expiration.purgeOnQuotaError).toBe(true);
    // wger sends no CORS headers, so its images are opaque (status 0).
    expect(cacheableResponse.statuses).toEqual([0, 200]);
  });
});
