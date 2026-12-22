import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";
import { ConfirmButton } from "../workouts/ConfirmButton";
import { refusal } from "./accountErrors";

type Invitation = {
  id: string;
  name: string;
  state: "waiting" | "expired" | "joined" | "left";
  expires_at: string;
};
type Listed = { invitations: Invitation[]; left: number };

const KEY = ["invitations"] as const;
const CODES = ["invite_limit", "already_used"] as const;

/** The owner's Settings: make a link for one person, and see who joined. */
export function Invitations() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const listed = useQuery({ queryKey: KEY, queryFn: () => api.get<Listed>("/invitations"), networkMode: "always" });
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const create = useMutation({
    mutationFn: () => api.post<Invitation & { token: string }>("/invitations", { name: name.trim() }),
    onSuccess: async () => {
      setName("");
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/invitations/${encodeURIComponent(id)}`),
    onSuccess: async (_, id) => {
      if (create.data?.id === id) create.reset(); // its link no longer works
      await refresh();
    },
  });
  const failure = create.error ?? remove.error;

  function submit(event: FormEvent) {
    event.preventDefault();
    remove.reset();
    create.mutate();
  }

  return (
    <section className="panel flex flex-col gap-4 p-4" aria-labelledby="invite-title">
      <h2 id="invite-title" className="font-bold">
        {t("invite.title")}
      </h2>
      <p className="text-sm text-muted">{t("invite.hint")}</p>
      {listed.isError && <p className="text-sm text-muted">{t("invite.loadFailed")}</p>}
      {create.data && (
        <NewLink key={create.data.id} name={create.data.name} link={`${window.location.origin}/join#${create.data.token}`} />
      )}
      {listed.data && (
        <>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("invite.name")}
              <input className="field" required maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <button className="btn-secondary" type="submit" disabled={create.isPending || name.trim() === "" || listed.data.left === 0}>
              {t("invite.create")}
            </button>
            <p className="text-sm text-muted">{t("invite.left", { count: listed.data.left })}</p>
          </form>
          {failure && (
            <p role="alert" className="text-sm text-danger">
              {t(`invite.errors.${refusal(failure, CODES)}`)}
            </p>
          )}
          {listed.data.invitations.length > 0 && (
            <ul aria-label={t("invite.list")} className="flex flex-col divide-y divide-border">
              {listed.data.invitations.map((i) => (
                <li key={i.id} className="flex min-h-12 items-center justify-between gap-3 py-2 text-sm">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold">{i.name}</span>
                    <span className="text-muted">
                      {t(`invite.state.${i.state}`, {
                        date: new Date(i.expires_at).toLocaleDateString(i18n.language, { day: "numeric", month: "long" }),
                      })}
                    </span>
                  </span>
                  {i.state !== "joined" && (
                    <ConfirmButton
                      className="min-h-11 shrink-0 border border-border px-3"
                      label={t("invite.remove")}
                      confirmLabel={t("invite.confirmRemove")}
                      onConfirm={() => {
                        if (create.isError) create.reset();
                        remove.mutate(i.id);
                      }}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** A link just made. The server keeps no copy of it, so it is only ever shown here. */
function NewLink({ name, link }: { name: string; link: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"copied" | "copyFailed" | null>(null);
  async function share() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text: t("invite.message"), url: link });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return; // the menu was closed
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      setState("copied");
    } catch {
      setState("copyFailed");
    }
  }
  return (
    <div className="unfold flex flex-col gap-3 border-l-4 border-hot bg-bg p-3">
      <p className="text-sm">{t("invite.ready", { name })}</p>
      <p className="text-sm font-semibold break-all select-all">{link}</p>
      <button type="button" className="btn-primary" onClick={() => void share()}>
        {t("invite.share")}
      </button>
      {state && (
        <p role="status" className="text-sm text-muted">
          {t(`invite.${state}`)}
        </p>
      )}
    </div>
  );
}
