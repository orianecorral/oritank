import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { endText } from "./GuestBanner";
import { ME_META_KEY, UNSYNCED_OWNER_META_KEY } from "./useMe";

async function keepUnsyncedChange() {
  await localDb.meta.put({ key: UNSYNCED_OWNER_META_KEY, value: "someone" });
  await localDb.outbox.put({ key: "workouts/w", store: "workouts", id: "w", queued_at: "2026-03-02T18:00:00.000Z" });
}

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();

afterEach(async () => {
  await localDb.meta.clear();
  await localDb.outbox.clear();
  Reflect.deleteProperty(navigator, "share");
});

describe("trying the app as a guest", () => {
  it("opens the demo from the login page and says when it ends", async () => {
    renderApp("/login");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Essayer sans compte" }));
    const banner = await screen.findByRole("complementary", { name: "Démo" });
    expect(banner).toHaveTextContent(/Tout s'efface demain à \d\d:\d\d\./);
    expect(backend.accountRequests).toEqual([["auth/guest", { language: "fr", timezone: expect.any(String) as string }]]);
  });

  it("never starts over changes that wait for their owner", async () => {
    await keepUnsyncedChange();
    renderApp("/login");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Essayer sans compte" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce téléphone garde des changements");
    expect(backend.accountRequests).toEqual([]);
    expect(await localDb.outbox.count()).toBe(1);
  });

  it.each([
    ["guests_full", "Trop de démos"],
    ["other", "Impossible de lancer la démo"],
  ])("explains a refusal (%s)", async (code, message) => {
    backend.accountRefusal = { status: 429, code };
    renderApp("/login");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Essayer sans compte" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });

  it("leaves after a second tap and forgets everything", async () => {
    backend.signedIn = true;
    backend.me = { guest_expires_at: tomorrow() };
    renderApp("/workout");
    const user = userEvent.setup();
    const banner = await screen.findByRole("complementary", { name: "Démo" });
    await user.click(within(banner).getByRole("button", { name: "Quitter" }));
    expect(backend.signedIn).toBe(true);
    await user.click(within(banner).getByRole("button", { name: "Tout effacer" }));
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
    expect(await localDb.meta.get(ME_META_KEY)).toBeUndefined();
  });

  it("has no password, deletion or invitations in Settings", async () => {
    backend.signedIn = true;
    backend.me = { guest_expires_at: tomorrow(), can_invite: false };
    renderApp("/settings");
    expect(await screen.findByRole("button", { name: "Quitter la démo" })).toBeInTheDocument();
    for (const name of ["Changer le mot de passe", "Supprimer mon compte", "Créer le lien"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("forgets a guest whose time is up, unsynced changes included", async () => {
    await localDb.meta.put({
      key: ME_META_KEY,
      value: { account_id: "g", email: "g@guest.invalid", athlete_id: "g", guest_expires_at: "2026-01-01T00:00:00Z" },
    });
    await localDb.outbox.put({ key: "workouts/w", store: "workouts", id: "w", queued_at: "2026-01-01T00:00:00.000Z" });
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
    expect(await localDb.outbox.count()).toBe(0);
    expect(await localDb.meta.get(UNSYNCED_OWNER_META_KEY)).toBeUndefined();
  });

  it("words the end from now", () => {
    const now = new Date(2026, 4, 13, 9, 0);
    expect(endText(new Date(2026, 4, 13, 23, 5), now, "fr")).toEqual({ day: "aujourd’hui", time: "23:05" });
    expect(endText(new Date(2026, 4, 14, 8, 0), now, "en").day).toBe("tomorrow");
    expect(endText(new Date(2026, 4, 12, 8, 0), now, "en").day).toBe("today");
  });
});

describe("joining with an invitation", () => {
  async function fill() {
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("E-mail"), "sam@example.com");
    await user.type(screen.getByLabelText("Mot de passe"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Créer mon compte" }));
  }

  it("creates the account and opens the app", async () => {
    renderApp("/join#secret-token");
    await fill();
    expect(await screen.findByRole("heading", { name: "Aujourd'hui" })).toBeInTheDocument();
    expect(backend.accountRequests).toEqual([
      ["invitations/check", { token: "secret-token" }],
      [
        "invitations/join",
        {
          token: "secret-token",
          email: "sam@example.com",
          password: "correct horse battery",
          language: "fr",
          timezone: expect.any(String) as string,
        },
      ],
    ]);
  });

  it("says when the e-mail is taken and keeps the form", async () => {
    renderApp("/join#secret-token");
    await screen.findByLabelText("E-mail");
    backend.accountRefusal = { status: 400, code: "email_taken" };
    await fill();
    expect(await screen.findByRole("alert")).toHaveTextContent("Un compte existe déjà");
    expect(screen.getByLabelText("E-mail")).toHaveValue("sam@example.com");
  });

  it("refuses a dead link before asking for anything", async () => {
    backend.accountRefusal = { status: 400, code: "invalid_link" };
    renderApp("/join#old");
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce lien n'est plus valable");
    expect(screen.queryByLabelText("E-mail")).not.toBeInTheDocument();
  });

  it("refuses an address without its token", async () => {
    renderApp("/join");
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce lien n'est plus valable");
    expect(backend.accountRequests).toEqual([]);
  });

  it("can check again after a network failure", async () => {
    backend.accountRefusal = { status: 500, code: "x" };
    renderApp("/join#secret-token");
    const retry = await screen.findByRole("button", { name: "Réessayer" });
    backend.accountRefusal = null;
    await userEvent.setup().click(retry);
    expect(await screen.findByLabelText("E-mail")).toBeInTheDocument();
  });

  it("does not replace the account in use, nor changes that wait for their owner", async () => {
    backend.signedIn = true;
    const first = renderApp("/join#secret-token");
    expect(await screen.findByText(/Tu utilises déjà un compte/)).toBeInTheDocument();
    first.unmount();
    backend.signedIn = false;
    await keepUnsyncedChange();
    await localDb.meta.delete(ME_META_KEY);
    renderApp("/join#secret-token");
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce téléphone garde des changements");
    expect(screen.queryByLabelText("E-mail")).not.toBeInTheDocument();
  });
});

describe("the owner's invitations", () => {
  async function open() {
    backend.signedIn = true;
    backend.me = { can_invite: true };
    renderApp("/settings");
    const user = userEvent.setup();
    return user;
  }

  it("makes a link to copy, lists it, then removes it", async () => {
    const user = await open();
    await user.type(await screen.findByLabelText("Pour qui ?"), "Sam");
    await user.click(screen.getByRole("button", { name: "Créer le lien" }));
    const link = `${window.location.origin}/join#secret-token`;
    expect(await screen.findByText(link)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Envoyer le lien" }));
    expect(await screen.findByText("Lien copié.")).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(link);

    const list = await screen.findByRole("list", { name: "Invitations" });
    expect(list).toHaveTextContent("SamEn attente jusqu'au 8 janvier");
    await user.click(within(list).getByRole("button", { name: "Retirer" }));
    await user.click(within(list).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(screen.queryByText(link)).not.toBeInTheDocument());
    expect(backend.invitations).toEqual([]);
  });

  it("opens the phone's share menu when there is one", async () => {
    const share = vi.fn().mockRejectedValueOnce(new DOMException("closed", "AbortError")).mockResolvedValue(undefined);
    const user = await open();
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    await user.type(await screen.findByLabelText("Pour qui ?"), "Sam");
    await user.click(screen.getByRole("button", { name: "Créer le lien" }));
    const send = await screen.findByRole("button", { name: "Envoyer le lien" });
    await user.click(send);
    await user.click(send);
    expect(share).toHaveBeenLastCalledWith({
      text: expect.stringContaining("oritank") as string,
      url: `${window.location.origin}/join#secret-token`,
    });
    expect(screen.queryByText("Lien copié.")).not.toBeInTheDocument();
  });

  it("explains a refusal, and keeps no button for people who joined", async () => {
    backend.invitations = [
      { id: "a", name: "Alex", state: "joined", created_at: "2031-01-01T10:00:00Z", expires_at: "2031-01-08T10:00:00Z" },
    ];
    backend.accountRefusal = { status: 400, code: "invite_limit" };
    const user = await open();
    const list = await screen.findByRole("list", { name: "Invitations" });
    expect(list).toHaveTextContent("A créé son compte");
    expect(within(list).queryByRole("button")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Pour qui ?"), "Sam");
    await user.click(screen.getByRole("button", { name: "Créer le lien" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Plus de place");
  });

  it("cannot delete the owner's account", async () => {
    await open();
    await screen.findByLabelText("Pour qui ?");
    expect(screen.queryByRole("button", { name: "Supprimer mon compte" })).not.toBeInTheDocument();
  });
});

describe("deleting the account", () => {
  async function erase() {
    backend.signedIn = true;
    backend.me = { can_invite: false };
    renderApp("/settings");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Supprimer mon compte" }));
    const form = screen.getByRole("form", { name: "Supprimer mon compte" });
    await user.type(within(form).getByLabelText("Mot de passe actuel"), "correct horse battery");
    await user.click(within(form).getByRole("button", { name: "Tout supprimer pour toujours" }));
    return { user, form };
  }

  it("asks for the password, then forgets the phone's copy", async () => {
    await erase();
    expect(await screen.findByText("Compte supprimé, avec tout son contenu.")).toBeInTheDocument();
    expect(backend.accountRequests).toEqual([["auth/delete-account", { password: "correct horse battery" }]]);
    expect(await localDb.meta.get(ME_META_KEY)).toBeUndefined();
  });

  it.each([
    [400, "wrong_password", "Le mot de passe est incorrect."],
    [429, "x", "Trop de tentatives"],
    [503, "try_later", "Rien n'a été effacé"],
  ])("keeps everything when refused (%s)", async (status, code, message) => {
    backend.accountRefusal = { status, code };
    const { user, form } = await erase();
    expect(await within(form).findByRole("alert")).toHaveTextContent(message);
    expect(backend.signedIn).toBe(true);
    await user.click(within(form).getByRole("button", { name: "Annuler" }));
    expect(screen.getByRole("button", { name: "Supprimer mon compte" })).toBeInTheDocument();
  });
});
