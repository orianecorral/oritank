import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { backend } from "../test/server";

describe("privacy page", () => {
  it("opens from the login page without an account, in both languages", async () => {
    renderApp("/login");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: "Confidentialité" }));
    expect(await screen.findByRole("heading", { name: "Confidentialité" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ton fichier Google Drive" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "English" }));
    expect(screen.getByRole("heading", { name: "Your Google Drive file" })).toBeInTheDocument();
    expect(screen.getByText(/Limited Use requirements/)).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Open oritank" }));
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
  });

  it("opens from the settings when signed in", async () => {
    backend.signedIn = true;
    renderApp("/settings");
    await userEvent.click(await screen.findByRole("link", { name: "Confidentialité" }));
    expect(await screen.findByRole("heading", { name: "Ce qu'oritank enregistre" })).toBeInTheDocument();
  });
});
