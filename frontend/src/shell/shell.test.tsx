import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import i18n from "../i18n";
import { backend } from "../test/server";
import { renderApp } from "../test/render";

describe("app shell", () => {
  it("navigates between the four tabs", async () => {
    backend.signedIn = true;
    renderApp("/");
    const user = userEvent.setup();
    const nav = await screen.findByRole("navigation");
    for (const [tab, heading] of [
      ["Programme", "Programme"],
      ["Progrès", "Progrès"],
      ["Historique", "Historique"],
      ["Aujourd'hui", "Aujourd'hui"],
    ]) {
      await user.click(within(nav).getByRole("link", { name: tab }));
      expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
    }
  });

  it("saves settings and switches the interface language live", async () => {
    backend.signedIn = true;
    renderApp("/settings");
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText("Langue"), "en");
    await user.clear(screen.getByLabelText("Fuseau horaire"));
    await user.type(screen.getByLabelText("Fuseau horaire"), "America/Montreal");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Settings saved.");
    expect(backend.settings).toEqual({
      language: "en",
      units: "kg",
      timezone: "America/Montreal",
    });
    expect(i18n.language).toBe("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("applies the athlete's saved language at start", async () => {
    backend.signedIn = true;
    backend.settings.language = "en";
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Today" })).toBeInTheDocument();
  });

  it("reports a failed save", async () => {
    backend.signedIn = true;
    renderApp("/settings");
    const user = userEvent.setup();
    await screen.findByLabelText("Langue");
    backend.signedIn = false; // the session expired meanwhile
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Connexion" })).toBeInTheDocument(),
    );
  });
});
