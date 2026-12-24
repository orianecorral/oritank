import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { localDb } from "../db/local";
import { GARMIN_KEY } from "../health/link";
import { backend } from "../test/server";
import { renderApp } from "../test/render";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined)); // React reports what a guard caught
afterEach(() => vi.restoreAllMocks());

it("shows the rest of Settings when one part breaks, and what went wrong", async () => {
  backend.signedIn = true;
  backend.me = { can_invite: true };
  await localDb.meta.put({
    key: GARMIN_KEY,
    value: { key: null, expires_on: null, done_at: "not a date", tried_at: new Date().toISOString(), refused: false },
  });
  renderApp("/settings");
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(/Montre Garmin.*n'a pas pu s'afficher/);
  expect(alert).toHaveTextContent("RangeError");
  expect(screen.getByRole("button", { name: "Se déconnecter" })).toBeInTheDocument();
  expect(screen.getByRole("navigation")).toBeInTheDocument();
});
