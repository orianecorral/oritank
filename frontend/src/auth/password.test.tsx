import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { backend } from "../test/server";

const NEW = "another fine password";

describe("password field", () => {
  it("shows and hides what was typed", async () => {
    renderApp("/login");
    const user = userEvent.setup();
    const field = await screen.findByLabelText("Mot de passe");
    expect(field).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Afficher" }));
    expect(field).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: "Masquer" }));
    expect(field).toHaveAttribute("type", "password");
  });
});

describe("forgotten password", () => {
  it("asks for a link with the e-mail already typed on the login page", async () => {
    renderApp("/login");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("E-mail"), "me@example.com");
    await user.click(screen.getByRole("link", { name: "Mot de passe oublié ?" }));
    expect(screen.getByLabelText("E-mail")).toHaveValue("me@example.com");
    await user.click(screen.getByRole("button", { name: "Envoyer le lien" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Si un compte existe pour me@example.com");
    expect(backend.passwordRequests).toEqual([["forgot-password", { email: "me@example.com" }]]);
    await user.click(screen.getByRole("link", { name: "Retour à la connexion" }));
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
  });

  it.each([
    [{ status: 503, code: "mail_not_configured" }, "L'envoi d'e-mails n'est pas encore configuré."],
    [{ status: 500 }, "Ça n'a pas marché."],
  ])("explains a refusal (%o)", async (refusal, message) => {
    backend.passwordRefusal = refusal;
    renderApp("/forgot-password");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("E-mail"), "me@example.com");
    await user.click(screen.getByRole("button", { name: "Envoyer le lien" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });

  it("sets the new password from the link, then asks to sign in", async () => {
    backend.signedIn = true; // signed in here too: the reset signs this device out
    renderApp("/reset-password#a-token");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Nouveau mot de passe"), NEW);
    await user.click(screen.getByRole("button", { name: "Valider le mot de passe" }));
    expect(await screen.findByText("Mot de passe changé. Connecte-toi avec le nouveau.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Connexion" })).toBeInTheDocument();
    expect(backend.passwordRequests).toEqual([["reset-password", { token: "a-token", password: NEW }]]);
  });

  it("offers a new link when this one no longer works", async () => {
    backend.passwordRefusal = { status: 400, code: "invalid_link" };
    renderApp("/reset-password#old");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Nouveau mot de passe"), NEW);
    await user.click(screen.getByRole("button", { name: "Valider le mot de passe" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce lien n'est plus valable.");
    await user.click(screen.getByRole("link", { name: "Demander un nouveau lien" }));
    expect(screen.getByRole("heading", { name: "Mot de passe oublié" })).toBeInTheDocument();
  });

  it("refuses an address without a token", async () => {
    renderApp("/reset-password");
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce lien n'est plus valable.");
    expect(screen.queryByLabelText("Nouveau mot de passe")).not.toBeInTheDocument();
  });
});

describe("changing the password in Settings", () => {
  async function fill() {
    backend.signedIn = true;
    renderApp("/settings");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Changer le mot de passe" }));
    await user.type(screen.getByLabelText("Mot de passe actuel"), backend.password);
    await user.type(screen.getByLabelText("Nouveau mot de passe"), NEW);
    return user;
  }

  it("saves it and says the other devices are signed out", async () => {
    const user = await fill();
    await user.click(screen.getByRole("button", { name: "Valider le mot de passe" }));
    expect(await screen.findByText("Mot de passe changé. Les autres appareils sont déconnectés.")).toBeInTheDocument();
    expect(backend.passwordRequests).toEqual([["password", { current_password: backend.password, password: NEW }]]);
  });

  it.each([
    [{ status: 400, code: "wrong_password" }, "Le mot de passe actuel est incorrect."],
    [{ status: 400, code: "weak_password" }, "au moins 12 caractères"],
    [{ status: 429 }, "Trop de tentatives"],
  ])("explains a refusal (%o) and stays signed in", async (refusal, message) => {
    backend.passwordRefusal = refusal;
    const user = await fill();
    await user.click(screen.getByRole("button", { name: "Valider le mot de passe" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.getByRole("heading", { name: "Réglages" })).toBeInTheDocument();
  });
});
