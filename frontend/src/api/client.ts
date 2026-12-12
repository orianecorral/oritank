/** Thin fetch wrapper for the same-origin backend under /api. */

export class ApiError extends Error {
  readonly status: number;
  readonly detail: unknown;

  constructor(status: number, detail: unknown) {
    super(`API error ${status}`);
    this.status = status;
    this.detail = detail;
  }
}

/** The session is missing or expired. */
export class Unauthenticated extends ApiError {}

/** A raw body (a file) sent as it is, with its own content type. */
type RawBody = { raw: Blob; contentType: string };

async function request<T>(method: string, path: string, body?: unknown, raw?: RawBody): Promise<T> {
  const init: RequestInit & { headers: Record<string, string> } = {
    method,
    credentials: "same-origin",
    headers: { accept: "application/json" },
  };
  if (raw !== undefined) {
    init.headers["content-type"] = raw.contentType;
    init.body = raw.raw;
  } else if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const response = await fetch(`/api${path}`, init);
  if (!response.ok) {
    const detail: unknown = await response
      .json()
      .then((body: { detail?: unknown }) => body.detail ?? null)
      .catch(() => null);
    if (response.status === 401) throw new Unauthenticated(401, detail);
    throw new ApiError(response.status, detail);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T = void>(path: string, body?: unknown) => request<T>("POST", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  delete: (path: string) => request<void>("DELETE", path),
  /** POST a file as the raw request body. */
  upload: <T>(path: string, file: Blob, contentType: string) =>
    request<T>("POST", path, undefined, { raw: file, contentType }),
};
