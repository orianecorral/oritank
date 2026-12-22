import { useCallback, useEffect, useRef, useState } from "react";
import { localDb } from "../db/local";
import { useLogWrite } from "../workouts/hooks";
import { type NoteTarget, dropDraft, keepDraft, saveNote } from "./draft";
import { MAX_NOTE } from "./tags";

const SAVE_AFTER_MS = 400;

type Props = {
  value: string;
  /** The row the text belongs to. Give the box a new `key` when it changes. */
  target: NoteTarget;
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
};

/**
 * A text box that saves by itself: shortly after a pause in typing, on leaving the box, when the
 * app goes to the background and when the page changes. It shows what is typed until that is
 * saved, then the stored text, so an edit from another device appears once nobody is typing.
 * Each keystroke is also kept as a draft, for a page killed before the save (see draft.ts).
 */
export function AutoText({ value, target, label, placeholder, autoFocus = false }: Props) {
  const write = useLogWrite();
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = useRef<(text: string) => Promise<void>>(async () => undefined);
  useEffect(() => {
    save.current = async (text) => {
      await write(() => saveNote(localDb, target, text, new Date()));
      dropDraft(target, text);
    };
  });

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const text = pending.current;
    if (text === null) return;
    pending.current = null;
    // The row may have been deleted meanwhile (its Exercise removed): there is no note to keep.
    await save.current(text).catch(() => undefined);
  }, []);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  return (
    <textarea
      className="field min-h-20 w-full resize-none py-2 [field-sizing:content]"
      rows={2}
      maxLength={MAX_NOTE}
      autoFocus={autoFocus}
      aria-label={label}
      placeholder={placeholder}
      value={draft ?? value}
      onChange={(e) => {
        setDraft(e.target.value);
        pending.current = e.target.value;
        keepDraft(target, e.target.value, new Date());
        clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
      }}
      onBlur={() =>
        void flush().then(() => {
          if (pending.current === null) setDraft(null);
        })
      }
    />
  );
}
