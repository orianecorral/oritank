/**
 * Service worker rule for Exercise Schema images (decision M1): cache-first, for the two
 * allow-listed https hosts, images only, so videos (4–30 MB) never enter it and stream
 * online only. wger sends no CORS headers, so its images are opaque responses whose size
 * can't be read: the bound is an entry count, a max age and purge-on-quota.
 *
 * `isSchemaImage` is serialised into the generated service worker, so it must stay
 * self-contained (no imports, no outside names).
 */
export function isSchemaImage({ url, request }: { url: URL; request: Request }): boolean {
  return (
    request.destination === "image" &&
    url.protocol === "https:" &&
    (url.hostname === "wger.de" || url.hostname === "upload.wikimedia.org")
  );
}

export const SCHEMA_IMAGE_CACHE = {
  urlPattern: isSchemaImage,
  handler: "CacheFirst",
  options: {
    cacheName: "exercise-schema-images",
    expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true },
    cacheableResponse: { statuses: [0, 200] },
  },
} as const;
