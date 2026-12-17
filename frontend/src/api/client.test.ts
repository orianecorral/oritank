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

  it("uploads a raw file body with its content type", async () => {
    const fetchMock = mockFetch(200, { ok: true });
    const file = new Blob(["PK"]);
    await expect(api.upload("/programs/import?filename=a.xlsx", file, "application/octet-stream")).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/programs/import?filename=a.xlsx");
    expect(init.method).toBe("POST");
    expect(init.headers["content-type"]).toBe("application/octet-stream");
    expect(init.body).toBe(file);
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

describe("dispositionName", () => {
  it("prefers the UTF-8 name, then the plain one", async () => {
    const { dispositionName } = await import("./client");
    expect(dispositionName("attachment; filename=\"Ete.xlsx\"; filename*=UTF-8''%C3%89t%C3%A9.xlsx")).toBe("Été.xlsx");
    expect(dispositionName('attachment; filename="Ete.xlsx"')).toBe("Ete.xlsx");
    expect(dispositionName("attachment; filename=\"Ete.xlsx\"; filename*=UTF-8''%E0%A4%A.xlsx")).toBe("Ete.xlsx");
    expect(dispositionName('attachment; filename=""')).toBeNull();
    expect(dispositionName("attachment")).toBeNull();
    expect(dispositionName(null)).toBeNull();
  });

  it("downloads a file and turns a refusal into an ApiError", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("PK", { headers: { "content-disposition": 'attachment; filename="a.xlsx"' } })));
    const file = await api.download("/exports/training");
    expect(file.filename).toBe("a.xlsx");
    expect(await file.blob.text()).toBe("PK");
    mockFetch(404, { detail: "Not found" });
    await expect(api.download("/programs/x/export")).rejects.toMatchObject({ status: 404 });
    mockFetch(400, {});
    await expect(api.download("/programs/x/export")).rejects.toMatchObject({ status: 400, detail: null });
  });
});
