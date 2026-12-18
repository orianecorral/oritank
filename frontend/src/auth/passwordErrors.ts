import { ApiError } from "../api/client";

const CODES = ["weak_password", "wrong_password", "invalid_link", "mail_not_configured"] as const;

/** The translation key for a refused password request. */
export function passwordErrorKey(error: unknown) {
  if (error instanceof ApiError) {
    const code = (error.detail as { code?: unknown } | null)?.code;
    const known = CODES.find((c) => c === code);
    if (known) return `password.errors.${known}` as const;
    if (error.status === 429) return "login.tooMany" as const;
  }
  return "password.errors.failed" as const;
}
