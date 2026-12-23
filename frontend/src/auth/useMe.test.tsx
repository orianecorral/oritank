import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { localDb } from "../db/local";
import { backend, server } from "../test/server";
import { forgetAccount, ME_KEY, ME_META_KEY, startFromMemory, UNSYNCED_OWNER_META_KEY, useMe } from "./useMe";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(async () => {
  await localDb.meta.clear();
  await localDb.catalogExercises.clear();
});

const ME = { account_id: "a1", email: "me@example.com", athlete_id: "t1" };

async function unsyncedWorkout() {
  await localDb.workouts.put({ id: "w" } as never);
  await localDb.outbox.put({ key: "workouts/w", store: "workouts", id: "w", queued_at: "2026-03-02T18:00:00.000Z" });
}

describe("an expired session with unsynced changes (#31)", () => {
  it("keeps them, and the Athlete they belong to, instead of erasing them", async () => {
    await localDb.meta.put({ key: ME_META_KEY, value: ME });
    await unsyncedWorkout();
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(await localDb.meta.get(ME_META_KEY)).toBeUndefined();
    expect((await localDb.meta.get(UNSYNCED_OWNER_META_KEY))?.value).toBe("t1");
    expect(await localDb.outbox.count()).toBe(1);
    expect(await localDb.workouts.get("w")).toBeDefined();
  });

  it("still keeps them when the signed-out app is opened again", async () => {
    await localDb.meta.put({ key: ME_META_KEY, value: ME });
    await unsyncedWorkout();
    for (let opened = 0; opened < 3; opened++) {
      const { result, unmount } = renderHook(() => useMe(), { wrapper });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      unmount();
    }
    expect((await localDb.meta.get(UNSYNCED_OWNER_META_KEY))?.value).toBe("t1");
    expect(await localDb.outbox.count()).toBe(1);
    expect(await localDb.workouts.get("w")).toBeDefined();
  });

  it("hands them back when the same Athlete signs in again", async () => {
    await localDb.meta.put({ key: UNSYNCED_OWNER_META_KEY, value: "t1" });
    await unsyncedWorkout();
    backend.signedIn = true;
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(ME));
    expect(await localDb.outbox.count()).toBe(1);
    expect(await localDb.meta.get(UNSYNCED_OWNER_META_KEY)).toBeUndefined();
  });

  it("erases them before another Athlete signs in, so they never reach that account", async () => {
    await localDb.meta.put({ key: UNSYNCED_OWNER_META_KEY, value: "someone-else" });
    await unsyncedWorkout();
    backend.signedIn = true;
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(ME));
    expect(await localDb.outbox.count()).toBe(0);
    expect(await localDb.workouts.count()).toBe(0);
    expect(await localDb.meta.get(UNSYNCED_OWNER_META_KEY)).toBeUndefined();
    expect((await localDb.meta.get(ME_META_KEY))?.value).toEqual(ME);
  });

  it("erases them when nobody is known to own them", async () => {
    await unsyncedWorkout();
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(await localDb.outbox.count()).toBe(0);
  });
});

describe("startFromMemory", () => {
  it("opens on the remembered Account while the server has not answered", async () => {
    await localDb.meta.put({ key: ME_META_KEY, value: ME });
    server.use(http.get("*/api/auth/me", () => new Promise<never>(() => {})));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await startFromMemory(client);
    const { result } = renderHook(() => useMe(), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    expect(result.current.data).toEqual(ME);
    expect(result.current.isFetching).toBe(true);
  });

  it("opens signed out when nobody is remembered, then lets the server correct it", async () => {
    backend.signedIn = true;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await startFromMemory(client);
    expect(client.getQueryData(ME_KEY)).toBeNull();
    const { result } = renderHook(() => useMe(), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(result.current.data).toEqual(ME));
  });

  it("leaves the question to the server when the phone's storage fails", async () => {
    const client = new QueryClient();
    const broken = { meta: { get: () => Promise.reject(new Error("no storage")) } } as unknown as typeof localDb;
    await startFromMemory(client, broken);
    expect(client.getQueryData(ME_KEY)).toBeUndefined();
  });
});

describe("useMe", () => {
  it("is null when signed out", async () => {
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it("surfaces server errors instead of pretending to be signed out", async () => {
    server.use(http.get("*/api/auth/me", () => new HttpResponse(null, { status: 503 })));
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
  });

  it("remembers the signed-in Account on the phone", async () => {
    backend.signedIn = true;
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(ME));
    expect((await localDb.meta.get(ME_META_KEY))?.value).toEqual(ME);
  });

  it("stays signed in from the remembered Account when the network is down", async () => {
    await localDb.meta.put({ key: ME_META_KEY, value: ME });
    server.use(http.get("*/api/auth/me", () => HttpResponse.error()));
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(ME));
  });

  it("forgets the remembered Account when the server says the session is gone", async () => {
    await localDb.meta.put({ key: ME_META_KEY, value: ME });
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(await localDb.meta.get(ME_META_KEY)).toBeUndefined();
  });

  it("forgetAccount clears the Account, the cached catalog, the logged training, the Programs and the outbox", async () => {
    await localDb.meta.bulkPut([
      { key: ME_META_KEY, value: ME },
      { key: "catalog", value: { etag: "x" } },
      { key: "device", value: "phone" },
      { key: "garmin:link", value: { key: "a-key" } },
      { key: "drive:link", value: { token: "a-token" } },
      { key: "syncCursor", value: "s.9" },
      { key: "lastSyncAt", value: "2026-03-02T18:00:00.000Z" },
    ]);
    await localDb.outbox.put({ key: "workouts/w", store: "workouts", id: "w", queued_at: "2026-03-02T18:00:00.000Z" });
    await localDb.catalogExercises.put({ id: "x" } as never);
    await localDb.workouts.put({ id: "w" } as never);
    await localDb.workoutBlocks.put({ id: "b" } as never);
    await localDb.workoutSets.put({ id: "s" } as never);
    await localDb.weighIns.put({ id: "i" } as never);
    await localDb.exerciseNotes.put({ id: "n" } as never);
    const programTables = [
      localDb.programs,
      localDb.programWeeks,
      localDb.programSessions,
      localDb.dayEntries,
      localDb.healthDays,
      localDb.workoutHearts,
      localDb.prescriptions,
      localDb.referenceMaxes,
      localDb.attemptPlans,
    ];
    for (const table of programTables) await table.put({ id: "p" } as never);
    await forgetAccount(localDb);
    expect(await localDb.meta.toArray()).toEqual([{ key: "device", value: "phone" }]);
    for (const table of [localDb.catalogExercises, localDb.workouts, localDb.workoutBlocks, localDb.workoutSets, localDb.weighIns, localDb.exerciseNotes, localDb.outbox, ...programTables]) {
      expect(await table.count()).toBe(0);
    }
  });
});
