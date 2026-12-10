import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { localDb } from "../db/local";
import i18n from "../i18n";
import { backend, server } from "./server";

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
