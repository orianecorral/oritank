/**
 * Lowercase, strip accents, turn punctuation into spaces, collapse spaces. Mirrors the
 * backend's `normalise_name`, so "Tractions Lestées!" matches the Alias "tractions lestees".
 */
export function normalise(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
