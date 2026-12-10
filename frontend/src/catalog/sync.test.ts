import { beforeEach, describe, expect, it } from "vitest";
import { localDb } from "../db/local";
import { backend } from "../test/server";
import { CATALOG, CURL, SQUAT } from "./fixtures";
import { CATALOG_META_KEY, syncCatalog } from "./sync";

const ATTRIBUTION = { dataset: "exercises-dataset", repository: "https://example.com/x", licence: "MIT" };

beforeEach(async () => {
  await localDb.catalogExercises.clear();
  await localDb.meta.clear();
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: ATTRIBUTION, exercises: CATALOG };
});

describe("syncCatalog", () => {
  it("fills the cache on the first load", async () => {
    expect(await syncCatalog(localDb)).toBe("updated");
    expect(await localDb.catalogExercises.count()).toBe(CATALOG.length);
    expect(await localDb.catalogExercises.get("sq")).toEqual(SQUAT);
    expect(await localDb.meta.get(CATALOG_META_KEY)).toEqual({
      key: CATALOG_META_KEY,
      value: { etag: 'W/"v1"', attribution: ATTRIBUTION },
    });
    expect(backend.catalogRequests).toEqual([null]);
  });

  it("keeps the cache when the server answers 304", async () => {
    await syncCatalog(localDb);
    expect(await syncCatalog(localDb)).toBe("unchanged");
    expect(backend.catalogRequests).toEqual([null, 'W/"v1"']);
    expect(await localDb.catalogExercises.count()).toBe(CATALOG.length);
  });

  it("replaces the cache when the version changes", async () => {
    await syncCatalog(localDb);
    backend.catalog = { version: "v2", attribution: ATTRIBUTION, exercises: [CURL] };
    expect(await syncCatalog(localDb)).toBe("updated");
    expect(await localDb.catalogExercises.toArray()).toEqual([CURL]);
  });

  it("keeps the cache when offline", async () => {
    await syncCatalog(localDb);
    backend.catalogOffline = true;
    expect(await syncCatalog(localDb)).toBe("offline");
    expect(await localDb.catalogExercises.count()).toBe(CATALOG.length);
  });

  it("reports a server error without touching the cache", async () => {
    await syncCatalog(localDb);
    backend.signedIn = false;
    expect(await syncCatalog(localDb)).toBe("failed");
    expect(await localDb.catalogExercises.count()).toBe(CATALOG.length);
  });
});
