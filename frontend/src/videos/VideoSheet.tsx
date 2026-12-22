import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isGuest, useMe } from "../auth/useMe";
import { localDb } from "../db/local";
import { FilePicker } from "../lib/FilePicker";
import { ConfirmButton } from "../workouts/ConfirmButton";
import { useLogWrite } from "../workouts/hooks";
import type { WorkoutSet } from "../workouts/types";
import { requestUpload } from "./hooks";
import {
  MAX_BYTES,
  MAX_PER_SET,
  type Part,
  type TrimError,
  firstPart,
  formatClock,
  nextPart,
  suggestSet,
  tenth,
  trimError,
  videoType,
} from "./logic";
import { Player } from "./Player";
import { type ClipDraft, VideoError, attachVideo, deleteClip, updateClip } from "./repo";
import { ANGLES, type Angle, type LiftVideo, type RepCall, type VideoType } from "./types";

/** A set the sheet can attach to, with its label ("Squat · set 2 L"). */
export type SetOption = { set: WorkoutSet; label: string };

const labelOf = (options: SetOption[], id: string) => options.find((o) => o.set.id === id)?.label ?? "";

type Props = {
  /** The set whose 🎥 was tapped. */
  setId: string;
  /** Every live set of the Workout, in order: a part can go to any of them. */
  options: SetOption[];
  /** Live clips by set id. */
  clips: Map<string, LiftVideo[]>;
  onClose: () => void;
};

/**
 * The Lift Videos of one set: plays the first one at once, lists them with their angle, and
 * attaches a new one while the set has fewer than two.
 */
export function VideoSheet({ setId, options, clips, onClose }: Props) {
  const { t } = useTranslation();
  const titleId = useId();
  const mine = clips.get(setId) ?? [];
  const [playing, setPlaying] = useState<string | null>(mine[0]?.id ?? null);
  const [attaching, setAttaching] = useState(mine.length === 0);
  const label = labelOf(options, setId);
  const write = useLogWrite();
  const guest = isGuest(useMe().data);
  const shown = mine.find((c) => c.id === playing) ?? mine[0];

  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/50" role="presentation">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[92dvh] w-full max-w-xl flex-col gap-3 overflow-y-auto border-t-2 border-hot bg-surface p-4 pb-[max(env(safe-area-inset-bottom),1rem)]"
      >
        <header className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-lg font-bold">
            {t("videos.sheet.title", { label })}
          </h2>
          <button type="button" className="px-3 py-1 text-sm text-muted" onClick={onClose}>
            {t("videos.sheet.close")}
          </button>
        </header>

        {shown && !attaching && <Player key={shown.id} clipId={shown.id} />}

        {mine.length > 0 && !attaching && (
          <ul className="flex flex-col gap-2" aria-label={t("videos.sheet.list")}>
            {mine.map((clip, i) => (
              <li key={clip.id} className="flex flex-col gap-2 rounded-lg border border-border p-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    className={`text-sm font-semibold ${clip.id === shown?.id ? "text-accent" : ""}`}
                    aria-pressed={clip.id === shown?.id}
                    onClick={() => setPlaying(clip.id)}
                  >
                    {t("videos.sheet.clip", {
                      n: i + 1,
                      start: formatClock(clip.trim_start_s),
                      end: formatClock(clip.trim_end_s),
                    })}
                  </button>
                  <ConfirmButton
                    className="rounded-lg border border-border px-2 py-1 text-xs"
                    label={t("videos.sheet.delete")}
                    confirmLabel={t("videos.sheet.confirmDelete")}
                    onConfirm={() => void write(() => deleteClip(localDb, clip.id, new Date()))}
                  />
                </div>
                <AngleChips
                  value={clip.angle}
                  name={t("videos.angle.of", { n: i + 1 })}
                  onChange={(angle) => void write(() => updateClip(localDb, clip.id, { angle }, new Date()))}
                />
                {clip.rep_calls.length > 0 && (
                  <p className="text-xs text-muted">
                    {clip.rep_calls
                      .map((c) => t(`videos.calls.summary.${c.call}`, { rep: c.rep, rule: c.rule ?? "" }).trim())
                      .join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}

        {guest && attaching ? (
          <p className="text-sm text-muted">{t("guest.noVideo")}</p>
        ) : attaching ? (
          <AttachForm
            setId={setId}
            options={options}
            clips={clips}
            onDone={() => setAttaching(false)}
            onCancel={mine.length > 0 ? () => setAttaching(false) : onClose}
          />
        ) : (
          mine.length < MAX_PER_SET && (
            <button type="button" className="btn-secondary" onClick={() => setAttaching(true)}>
              {t("videos.sheet.attach")}
            </button>
          )
        )}
      </section>
    </div>
  );
}

function AngleChips({ value, name, onChange }: { value: Angle; name: string; onChange: (a: Angle) => void }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={name} className="flex flex-wrap gap-1.5">
      {ANGLES.map((angle) => (
        <button
          key={angle}
          type="button"
          aria-pressed={value === angle}
          className={`min-h-9 border px-3 text-sm ${value === angle ? "border-hot bg-hot-fill text-accent-text" : "border-border"}`}
          onClick={() => onChange(angle)}
        >
          {t(`videos.angle.${angle}`)}
        </button>
      ))}
    </div>
  );
}

const TIP_META_KEY = "videoTipSeen";

/** The filming tip, shown until the Athlete dismisses it once. */
function FilmingTip() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const seen = useQuery({
    queryKey: ["meta", TIP_META_KEY],
    queryFn: async () => Boolean((await localDb.meta.get(TIP_META_KEY))?.value),
    networkMode: "always",
  });
  if (seen.data !== false) return null;
  return (
    <aside className="flex items-start justify-between gap-2 rounded-lg bg-bg p-3 text-sm" aria-label={t("videos.tip.label")}>
      <p>{t("videos.tip.text")}</p>
      <button
        type="button"
        className="shrink-0 font-semibold text-accent"
        onClick={() =>
          void localDb.meta
            .put({ key: TIP_META_KEY, value: true })
            .then(() => queryClient.invalidateQueries({ queryKey: ["meta", TIP_META_KEY] }))
        }
      >
        {t("videos.tip.ok")}
      </button>
    </aside>
  );
}

type Picked = { file: File; type: VideoType; url: string | null; duration: number | null; recordedAt: string };
type DraftPart = Part & { setId: string; angle: Angle; repCalls: RepCall[] };

function AttachForm({
  setId,
  options,
  clips,
  onDone,
  onCancel,
}: Omit<Props, "onClose"> & { onDone: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const write = useLogWrite();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [pickError, setPickError] = useState<"type" | "size" | null>(null);
  const [parts, setParts] = useState<DraftPart[]>([]);
  const [saveError, setSaveError] = useState<VideoError["code"] | "failed" | null>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const sets = useMemo(() => options.map((o) => o.set), [options]);
  const suggestion = picked ? suggestSet(sets, picked.recordedAt) : null;

  useEffect(() => () => void (picked?.url && URL.revokeObjectURL(picked.url)), [picked]);

  function pick(file: File) {
    setSaveError(null);
    const type = videoType(file);
    setPickError(type === null ? "type" : file.size > MAX_BYTES || file.size === 0 ? "size" : null);
    if (type === null || file.size > MAX_BYTES || file.size === 0) return setPicked(null);
    const url = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
    setPicked({ file, type, url, duration: null, recordedAt: new Date(file.lastModified || Date.now()).toISOString() });
    setParts([{ ...firstPart(null), setId, angle: "side", repCalls: [] }]);
  }

  function knowDuration(duration: number) {
    if (!picked || !Number.isFinite(duration) || duration <= 0) return;
    setPicked({ ...picked, duration });
    // The first part covers the whole clip (or its first minute) until the Athlete trims it.
    setParts((ps) => (ps.length === 1 && ps[0]!.start === 0 ? [{ ...ps[0]!, ...firstPart(duration) }] : ps));
  }

  const change = (i: number, patch: Partial<DraftPart>) => setParts((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const errors: (TrimError | null)[] = parts.map((p) => trimError(p, picked?.duration ?? null));
  const last = parts.at(-1);
  const more = last ? nextPart(last, picked?.duration ?? null) : null;

  async function save(chosen: Picked) {
    const drafts: ClipDraft[] = parts.map((p) => ({ ...p }));
    try {
      await write(() =>
        attachVideo(
          localDb,
          { blob: chosen.file, contentType: chosen.type, durationS: chosen.duration, recordedAt: chosen.recordedAt },
          drafts,
          new Date(),
        ),
      );
    } catch (error) {
      // A VideoError, or the phone refusing to store it (a full disk is the likely one).
      return setSaveError(error instanceof VideoError ? error.code : "failed");
    }
    requestUpload();
    onDone();
  }

  const room = (id: string) => MAX_PER_SET - (clips.get(id)?.length ?? 0);

  return (
    <div className="flex flex-col gap-3">
      <FilmingTip />
      <FilePicker
        label={t("videos.attach.pick")}
        button={t("videos.attach.pick")}
        hideLabel
        accept="video/mp4,video/quicktime,video/webm,video/*"
        onFile={pick}
      />
      {pickError && (
        <p role="alert" className="text-sm text-danger">
          {t(`videos.attach.error.${pickError}`)}
        </p>
      )}

      {picked && (
        <>
          {picked.url && (
            <video
              ref={preview}
              src={picked.url}
              className="aspect-video w-full rounded-lg bg-black"
              controls
              playsInline
              muted
              preload="metadata"
              aria-label={t("videos.attach.preview")}
              onLoadedMetadata={(e) => knowDuration(e.currentTarget.duration)}
            />
          )}
          {suggestion && suggestion.id !== parts[0]?.setId && (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {t("videos.attach.suggested", { label: labelOf(options, suggestion.id) })}
              <button type="button" className="font-semibold text-accent" onClick={() => change(0, { setId: suggestion.id })}>
                {t("videos.attach.useSuggestion")}
              </button>
            </p>
          )}

          <ol className="flex flex-col gap-3">
            {parts.map((part, i) => (
              <PartEditor
                key={i}
                n={i + 1}
                part={part}
                error={errors[i] ?? null}
                options={options}
                room={room}
                canRemove={parts.length > 1}
                currentTime={() => tenth(preview.current?.currentTime ?? 0)}
                onChange={(patch) => change(i, patch)}
                onRemove={() => setParts((ps) => ps.filter((_, j) => j !== i))}
              />
            ))}
          </ol>
          {more && (
            <button
              type="button"
              className="btn-secondary min-h-10 text-sm"
              onClick={() => setParts((ps) => [...ps, { ...more, setId: last!.setId, angle: last!.angle, repCalls: [] }])}
            >
              {t("videos.attach.addPart")}
            </button>
          )}
        </>
      )}

      {saveError && (
        <p role="alert" className="text-sm text-danger">
          {t(`videos.attach.error.${saveError}`)}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" className="btn-primary flex-1" disabled={!picked || errors.some((e) => e !== null)} onClick={() => void save(picked!)}>
          {t("videos.attach.save")}
        </button>
        <button type="button" className="btn-secondary" onClick={onCancel}>
          {t("videos.attach.cancel")}
        </button>
      </div>
    </div>
  );
}

type PartProps = {
  n: number;
  part: DraftPart;
  error: TrimError | null;
  options: SetOption[];
  room: (setId: string) => number;
  canRemove: boolean;
  currentTime: () => number;
  onChange: (patch: Partial<DraftPart>) => void;
  onRemove: () => void;
};

function PartEditor({ n, part, error, options, room, canRemove, currentTime, onChange, onRemove }: PartProps) {
  const { t } = useTranslation();
  const seconds = (value: string) => (value.trim() === "" ? Number.NaN : Number(value.replace(",", ".")));
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-2" aria-label={t("videos.part.label", { n })}>
      <label className="flex flex-col gap-1 text-sm">
        {t("videos.part.set")}
        <select
          className="h-10 rounded-md border border-border bg-surface px-2"
          value={part.setId}
          onChange={(e) => onChange({ setId: e.target.value })}
        >
          {options.map((o) => (
            <option key={o.set.id} value={o.set.id} disabled={room(o.set.id) <= 0 && o.set.id !== part.setId}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <TrimField
          label={t("videos.part.start")}
          value={part.start}
          onChange={(start) => onChange({ start })}
          parse={seconds}
          here={t("videos.part.startHere")}
          onHere={() => onChange({ start: currentTime() })}
        />
        <TrimField
          label={t("videos.part.end")}
          value={part.end}
          onChange={(end) => onChange({ end })}
          parse={seconds}
          here={t("videos.part.endHere")}
          onHere={() => onChange({ end: currentTime() })}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {t(`videos.part.error.${error}`)}
        </p>
      )}
      <AngleChips value={part.angle} name={t("videos.angle.label")} onChange={(angle) => onChange({ angle })} />
      <RepCalls calls={part.repCalls} onChange={(repCalls) => onChange({ repCalls })} />
      {canRemove && (
        <button type="button" className="self-start text-sm text-danger" onClick={onRemove}>
          {t("videos.part.remove", { n })}
        </button>
      )}
    </li>
  );
}

type TrimProps = {
  label: string;
  value: number;
  parse: (text: string) => number;
  onChange: (value: number) => void;
  here: string;
  onHere: () => void;
};

function TrimField({ label, value, parse, onChange, here, onHere }: TrimProps) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1 text-sm">
      <label className="flex flex-col gap-1">
        {label}
        <input
          className="h-10 rounded-md border border-border bg-surface px-2"
          inputMode="decimal"
          value={text ?? String(value)}
          onChange={(e) => {
            setText(e.target.value);
            onChange(parse(e.target.value));
          }}
          onBlur={() => setText(null)}
        />
      </label>
      <button
        type="button"
        className="self-start text-xs font-semibold text-accent"
        onClick={() => {
          setText(null);
          onHere();
        }}
      >
        {here}
      </button>
    </div>
  );
}

/** Optional per-rep calls: rep or no rep, and the rule behind a no rep. */
function RepCalls({ calls, onChange }: { calls: RepCall[]; onChange: (calls: RepCall[]) => void }) {
  const { t } = useTranslation();
  const set = (i: number, patch: Partial<RepCall>) => onChange(calls.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="flex flex-col gap-1.5">
      {calls.map((call, i) => (
        <div key={i} className="flex items-center gap-2 text-sm">
          <span className="w-14 shrink-0">{t("videos.calls.repN", { rep: call.rep })}</span>
          <button
            type="button"
            aria-pressed={call.call === "no_rep"}
            aria-label={t("videos.calls.toggle", { rep: call.rep })}
            className={`min-h-9 border px-3 ${call.call === "no_rep" ? "border-danger text-danger" : "border-text text-text"}`}
            onClick={() => set(i, { call: call.call === "rep" ? "no_rep" : "rep" })}
          >
            {t(`videos.calls.${call.call}`)}
          </button>
          <input
            className="h-9 min-w-0 flex-1 rounded-md border border-border bg-surface px-2"
            maxLength={120}
            placeholder={t("videos.calls.rulePlaceholder")}
            aria-label={t("videos.calls.rule", { rep: call.rep })}
            value={call.rule ?? ""}
            onChange={(e) => set(i, { rule: e.target.value === "" ? null : e.target.value })}
          />
          <button
            type="button"
            className="h-9 w-7 text-lg text-muted"
            aria-label={t("videos.calls.remove", { rep: call.rep })}
            onClick={() => onChange(calls.filter((_, j) => j !== i).map((c, j) => ({ ...c, rep: j + 1 })))}
          >
            {"×"}
          </button>
        </div>
      ))}
      {calls.length < 100 && (
        <button
          type="button"
          className="self-start text-sm font-semibold text-accent"
          onClick={() => onChange([...calls, { rep: calls.length + 1, call: "rep", rule: null }])}
        >
          {t("videos.calls.add")}
        </button>
      )}
    </div>
  );
}
