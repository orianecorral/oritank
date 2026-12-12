import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { localDb } from "../db/local";
import { syncIdle } from "../sync/sync";
import i18n from "../i18n";
import { backend, server } from "./server";

// fake-indexeddb clones with Node's structuredClone, which keeps Node's Blobs but empties
// jsdom's: the Lift Video queue (#40) keeps originals as Blobs in Dexie.
globalThis.Blob = NodeBlob as unknown as typeof Blob;
globalThis.File = NodeFile as unknown as typeof File;

// findBy* waits 1 s by default, too short when the whole suite runs with coverage on 4 cores.
configure({ asyncUtilTimeout: 5000 });

let realFetch: typeof fetch;

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
  // Node's fetch can't resolve "/api/..." on its own; the browser resolves it against the page.
  realFetch = globalThis.fetch;
  globalThis.fetch = (input, init) =>
    realFetch(
      typeof input === "string" && input.startsWith("/")
        ? new URL(input, window.location.origin)
        : input,
      init,
    );
});
beforeEach(async () => {
  await syncIdle(localDb); // a sync run left from the last test must not write into this one
  backend.reset();
  await Promise.all(localDb.tables.map((table) => table.clear()));
  await i18n.changeLanguage("fr");
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => {
  globalThis.fetch = realFetch;
  server.close();
});
