import type { CatalogExercise, SchemaMedia } from "./types";

/**
 * The Exercise Schema's media is hot-linked over https from these hosts only (decision M1).
 * The server checks the same list when it builds and seeds `media.json`; the phone checks
 * again before anything is rendered or linked.
 */
export const MEDIA_HOSTS = ["wger.de", "upload.wikimedia.org"] as const;
const LINK_HOSTS = [...MEDIA_HOSTS, "commons.wikimedia.org", "creativecommons.org"] as const;

/** Licences shown on the Sheet (decision M4), with the i18n key of their label. */
export const LICENCE_LABELS: Record<string, string> = {
  "CC-BY-SA-3.0": "sheet.licence.ccBySa3",
  "CC-BY-SA-4.0": "sheet.licence.ccBySa4",
  "CC0-1.0": "sheet.licence.cc0",
  PD: "sheet.licence.pd",
};

// Whitespace, control characters and backslashes: the browser would rewrite the URL.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\s\u0000-\u001f\u007f\\]/;

/** The i18n key of a licence's label; an unknown code (never shown: see `safeMedia`) is itself. */
export function licenceLabelKey(code: string): string {
  return LICENCE_LABELS[code] ?? code;
}

function isAllowed(url: unknown, hosts: readonly string[]): url is string {
  // Canonical text only, so what is checked is what the browser loads: the prefix pins the
  // https scheme and the exact host, and leaves no room for userinfo or a port.
  if (typeof url !== "string" || UNSAFE_CHARS.test(url)) return false;
  return hosts.some((host) => url.startsWith(`https://${host}/`));
}

export function isAllowedMediaUrl(url: unknown): url is string {
  return isAllowed(url, MEDIA_HOSTS);
}

export function isAllowedLinkUrl(url: unknown): url is string {
  return isAllowed(url, LINK_HOSTS);
}

function isSafe(item: SchemaMedia): boolean {
  return (
    (item.kind === "image" || item.kind === "video") &&
    isAllowedMediaUrl(item.url) &&
    (item.thumb_url === null || isAllowedMediaUrl(item.thumb_url)) &&
    item.licence in LICENCE_LABELS &&
    isAllowedLinkUrl(item.licence_url) &&
    isAllowedLinkUrl(item.source_url) &&
    typeof item.author === "string" &&
    item.author.trim() !== ""
  );
}

/** The items that may be shown: anything off the allow-list or without its credits is dropped. */
export function safeMedia(media: SchemaMedia[] | undefined): SchemaMedia[] {
  return (media ?? []).filter(isSafe);
}

export type Schema = { media: SchemaMedia[]; from: CatalogExercise | null };

/** The Exercise's own Schema, else (for a Variation) its parent's, else none. */
export function schemaFor(exercise: CatalogExercise, byId: ReadonlyMap<string, CatalogExercise>): Schema {
  const own = safeMedia(exercise.media);
  if (own.length > 0) return { media: own, from: null };
  const parent = exercise.parent_id ? byId.get(exercise.parent_id) : undefined;
  const inherited = parent ? safeMedia(parent.media) : [];
  return inherited.length > 0 && parent ? { media: inherited, from: parent } : { media: [], from: null };
}
