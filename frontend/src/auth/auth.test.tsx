import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { backend } from "../test/server";
import { renderApp } from "../test/render";
import { localDb } from "../db/local";
import { ME_META_KEY } from "./useMe";

async function signIn(password = backend.password) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("E-mail"), "me@example.com");
  await user.type(screen.getByLabelText("Mot de passe"), password);
  await user.click(screen.getByRole("button", { name: "Se connecter" }));
  return user;
}

describe("sign-in", () => {
  it("sends a signed-out visitor to the login page", async () => {
    renderApp("/progress");
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
  });

  it("lands on the Workout tab after signing in", async () => {
    renderApp("/");
    await signIn();
    expect(await screen.findByRole("heading", { name: "Aujourd'hui" })).toBeInTheDocument();
  });

  it("shows the French error on a wrong password", async () => {
    renderApp("/login");
    await signIn("wrong password!!");
    expect(await screen.findByRole("alert")).toHaveTextContent("E-mail ou mot de passe incorrect.");
  });

  it("explains a lockout", async () => {
    backend.failLoginWith = 429;
    renderApp("/login");
    await signIn();
    expect(await screen.findByRole("alert")).toHaveTextContent("Trop de tentatives");
  });

  it("explains a network or server failure", async () => {
    backend.failLoginWith = 500;
    renderApp("/login");
    await signIn();
    expect(await screen.findByRole("alert")).toHaveTextContent("Connexion impossible");
  });

  it("skips the login page when already signed in", async () => {
    backend.signedIn = true;
    renderApp("/login");
    expect(await screen.findByRole("heading", { name: "Aujourd'hui" })).toBeInTheDocument();
  });

  it("signs out from Settings", async () => {
    backend.signedIn = true;
    renderApp("/settings");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Se déconnecter" }));
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
    await waitFor(() => expect(backend.signedIn).toBe(false));
    expect(await localDb.meta.get(ME_META_KEY)).toBeUndefined();
  });
});
