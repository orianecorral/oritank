import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, Unauthenticated, api } from "./client";

function mockFetch(status: number, body?: unknown) {
  const fn = vi.fn().mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe("api client", () => {
  it("calls same-origin /api with credentials and returns JSON", async () => {
    const fetchMock = mockFetch(200, { status: "ok" });
    await expect(api.get("/health")).resolves.toEqual({ status: "ok" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/health");
    expect(init.credentials).toBe("same-origin");
  });

  it("sends JSON bodies", async () => {
    const fetchMock = mockFetch(204);
    await expect(api.post("/auth/login", { email: "a@b.co" })).resolves.toBeUndefined();
    const [, init] = fetchMock.mock.calls[0]!;
    expect(init.method).toBe("POST");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(init.body).toBe('{"email":"a@b.co"}');
  });

  it("turns 401 into Unauthenticated", async () => {
    mockFetch(401, { detail: "Not signed in" });
    await expect(api.get("/auth/me")).rejects.toBeInstanceOf(Unauthenticated);
  });

  it("turns other errors into ApiError with status and detail", async () => {
    mockFetch(429, { detail: "Too many attempts, try later" });
    const error = await api.post("/auth/login", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, detail: "Too many attempts, try later" });
  });

  it("copes with an error that has no JSON body", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("boom", { status: 500 })));
    await expect(api.get("/x")).rejects.toMatchObject({ status: 500, detail: null });
  });
});
