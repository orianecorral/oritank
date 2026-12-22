import { ApiError } from "../api/client";

/** The refusal code of a failed request if it is one of `codes`, else "failed". */
export function refusal<T extends string>(error: unknown, codes: readonly T[]): T | "failed" {
  const code = error instanceof ApiError ? (error.detail as { code?: unknown } | null)?.code : undefined;
  return codes.find((c) => c === code) ?? "failed";
}

/** What the phone says about itself when it opens an Account. */
export function phoneSettings(language: string): { language: string; timezone: string } {
  return { language, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Paris" };
}
