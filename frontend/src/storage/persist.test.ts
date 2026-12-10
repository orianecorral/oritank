import { afterEach, describe, expect, it, vi } from "vitest";
import { requestPersistentStorage, storageStatus } from "./persist";

function stubStorage(persisted: boolean, grant: boolean) {
  const persist = vi.fn().mockResolvedValue(grant);
  vi.stubGlobal("navigator", {
    ...navigator,
    storage: { persisted: vi.fn().mockResolvedValue(persisted), persist },
  });
  return persist;
}

afterEach(() => vi.unstubAllGlobals());

describe("persistent storage", () => {
  it("asks once when not yet persisted", async () => {
    const persist = stubStorage(false, true);
    await expect(requestPersistentStorage()).resolves.toBe("persisted");
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("does not ask again when already persisted", async () => {
    const persist = stubStorage(true, true);
    await expect(requestPersistentStorage()).resolves.toBe("persisted");
    expect(persist).not.toHaveBeenCalled();
  });

  it("reports a refusal", async () => {
    stubStorage(false, false);
    await expect(requestPersistentStorage()).resolves.toBe("not-persisted");
  });

  it("copes with browsers without the API", async () => {
    vi.stubGlobal("navigator", { ...navigator, storage: undefined });
    await expect(requestPersistentStorage()).resolves.toBe("unknown");
    await expect(storageStatus()).resolves.toBe("unknown");
  });
});

describe("storage status", () => {
  it("reports persisted and not-persisted", async () => {
    stubStorage(true, true);
    await expect(storageStatus()).resolves.toBe("persisted");
    stubStorage(false, true);
    await expect(storageStatus()).resolves.toBe("not-persisted");
  });
});
