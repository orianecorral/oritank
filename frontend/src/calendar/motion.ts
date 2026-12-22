/**
 * Moving things on the calendar by hand, and the way they land.
 *
 * A finger holds an item for a moment to pick it up, so a plain swipe still scrolls the page; a
 * mouse just drags. Everything seen while dragging (the copy under the finger, the lit day) is
 * drawn straight on the page, outside React, to stay smooth. Once the change is stored and the
 * items have their new places, `settle` slides each from where it was to where it is.
 */
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";

const HOLD_MS = 200;
/** A finger may tremble this much before a hold counts as a scroll. */
const SLOP_PX = 9;
const HOVER_WEEK_MS = 380;
const EASE = "cubic-bezier(0.16, 1, 0.3, 1)";

export type DragHandlers = {
  /** Whether this item may move; when not, the caller says why. */
  grab: (id: string) => boolean;
  /** Store the move. Null when it is refused or changes nothing: the item goes back. */
  drop: (id: string, day: string) => Promise<unknown> | null;
  /** The finger rests on another Week while dragging. */
  week: (monday: string) => void;
};

type Pending = { rects: Map<string, DOMRect>; moved: string | null; ghost: HTMLElement | null };
type Drag = { id: string; ghost: HTMLElement; dx: number; dy: number; x: number; y: number; tilt: number; over: Element | null };

const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function animate(el: Element | null | undefined, frames: Keyframe[], options: KeyframeAnimationOptions): Animation | null {
  return el && typeof el.animate === "function" && !calm() ? el.animate(frames, options) : null;
}

const itemsIn = (root: Element) => [...root.querySelectorAll<HTMLElement>("[data-item]")];
const itemOf = (root: Element, id: string) => itemsIn(root).find((el) => el.dataset.item === id);

export function shake(root: Element | null, id: string): void {
  if (!root) return;
  const frames = [0, -6, 5, -3, 0].map((x) => ({ transform: `translateX(${x}px)` }));
  animate(itemOf(root, id), frames, { duration: 340 });
}

/** The moment a Session lands: the bar bounces on its pins, the block squashes and its neighbours hop. */
function land(root: Element, el: HTMLElement): void {
  navigator.vibrate?.(18);
  if (el.dataset.look === "bar") {
    const fall = [0, -7, 0, -2, 0].map((y, i) => ({ transform: `translateY(${y}px) rotate(${[0, -0.8, 0, 0.4, 0][i]}deg)` }));
    animate(el, fall, { duration: 380, easing: "ease-out" });
    animate(root.querySelector("[data-rack]"), [0, 3, -1.5, 0].map((y) => ({ transform: `translateY(${y}px)` })), { duration: 260 });
    return;
  }
  el.style.transformOrigin = "bottom";
  animate(el, ["1, 1", "1.18, 0.72", "0.95, 1.07", "1, 1"].map((s) => ({ transform: `scale(${s})` })), { duration: 340 });
  const cell = el.closest("[data-day]");
  for (const next of [cell?.previousElementSibling, cell?.nextElementSibling]) {
    animate(next?.querySelector("[data-item]"), [0, -6, 0].map((y) => ({ transform: `translateY(${y}px)` })), { duration: 340 });
  }
}

/**
 * `signature` changes when any item changes day. Returns the ref for the element holding the
 * items, and `remember`, to call just before a change made without dragging.
 */
export function useCalendarMotion(signature: string, handlers: DragHandlers): { root: RefObject<HTMLDivElement | null>; remember: () => void } {
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(handlers);
  const pending = useRef<Pending | null>(null);
  const held = useRef<string | null>(null);
  useEffect(() => {
    latest.current = handlers;
  });

  const remember = useCallback(() => {
    if (!root.current) return;
    pending.current = { rects: new Map(itemsIn(root.current).map((el) => [el.dataset.item!, el.getBoundingClientRect()])), moved: null, ghost: null };
  }, []);

  // The held item stays faint where it was, on whichever Week is shown.
  useLayoutEffect(() => {
    if (!root.current || held.current === null) return;
    itemOf(root.current, held.current)?.setAttribute("data-held", "");
  });

  useLayoutEffect(() => {
    const before = pending.current;
    const area = root.current;
    pending.current = null;
    if (!before || !area) return;
    release(area);
    before.ghost?.remove();
    for (const el of itemsIn(area)) {
      const was = before.rects.get(el.dataset.item!);
      if (!was) continue;
      const now = el.getBoundingClientRect();
      const [x, y] = [was.left - now.left, was.top - now.top];
      const moved = el.dataset.item === before.moved;
      if (!moved && Math.abs(x) + Math.abs(y) < 2) continue;
      const slide = animate(el, [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], {
        duration: moved ? 170 : 380,
        easing: moved ? "ease-in" : EASE,
      });
      if (moved && slide) slide.onfinish = () => land(area, el);
    }
    function release(from: Element) {
      held.current = null;
      for (const el of from.querySelectorAll("[data-held]")) el.removeAttribute("data-held");
    }
  }, [signature]);

  useEffect(() => {
    const area = root.current;
    if (!area) return;
    let press: { id: string; x: number; y: number; pointer: number; el: HTMLElement; mouse: boolean; hold?: ReturnType<typeof setTimeout> } | null = null;
    let drag: Drag | null = null;
    let hover: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let swallowClick = false;

    const letGo = () => {
      held.current = null;
      for (const el of area.querySelectorAll("[data-held]")) el.removeAttribute("data-held");
    };
    const unlight = () => {
      clearTimeout(hover);
      for (const el of area.querySelectorAll("[data-over]")) el.removeAttribute("data-over");
    };

    /** Put the copy under the finger and light the day below it. */
    const place = () => {
      if (!drag) return;
      const { ghost, x, y, dx, dy } = drag;
      ghost.style.left = `${x - dx}px`;
      ghost.style.top = `${y - dy}px`;
      ghost.style.transform = `rotate(${Math.max(-7, Math.min(7, drag.tilt))}deg) scale(1.05)`;
      const over = document.elementFromPoint?.(x, y)?.closest("[data-day], [data-monday]") ?? null;
      const target = over && area.contains(over) ? over : null;
      if (target === drag.over) return;
      unlight();
      drag.over = target;
      target?.setAttribute("data-over", "");
      const monday = target?.getAttribute("data-monday");
      if (monday) hover = setTimeout(() => latest.current.week(monday), HOVER_WEEK_MS);
    };

    /** Near an edge, the page (or the strip of Weeks) moves along. */
    const drift = () => {
      if (!drag) return;
      const { x, y } = drag;
      const strip = area.querySelector<HTMLElement>("[data-strip]");
      if (strip && drag.over?.hasAttribute("data-monday")) {
        const box = strip.getBoundingClientRect();
        if (x > box.right - 44) strip.scrollLeft += 5;
        else if (x < box.left + 44) strip.scrollLeft -= 5;
      } else if (y < 70) window.scrollBy(0, -7);
      else if (y > window.innerHeight - 90) window.scrollBy(0, 7);
      drag.tilt *= 0.9;
      place();
      frame = requestAnimationFrame(drift);
    };

    const pick = () => {
      if (!press) return;
      const { id, x, y, el, pointer } = press;
      swallowClick = true;
      if (!latest.current.grab(id)) {
        press = null;
        return;
      }
      const box = el.getBoundingClientRect();
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.removeAttribute("data-item");
      ghost.setAttribute("aria-hidden", "true");
      ghost.classList.add("cal-ghost");
      ghost.style.width = `${box.width}px`;
      ghost.style.height = `${box.height}px`;
      area.append(ghost);
      held.current = id;
      el.setAttribute("data-held", "");
      drag = { id, ghost, dx: x - box.left, dy: y - box.top, x, y, tilt: 0, over: null };
      // From here the moves come to the area even if the Week shown changes under the finger.
      try {
        area.setPointerCapture(pointer);
      } catch {
        // The finger already left: `up` or `cancel` follows.
      }
      navigator.vibrate?.(10);
      place();
      frame = requestAnimationFrame(drift);
    };

    const stop = () => {
      clearTimeout(press?.hold);
      cancelAnimationFrame(frame);
      unlight();
      press = null;
      const was = drag;
      drag = null;
      return was;
    };

    /** Nothing changed: the copy flies back to its place. */
    const goBack = ({ id, ghost }: Drag) => {
      const home = itemOf(area, id)?.getBoundingClientRect();
      const now = ghost.getBoundingClientRect();
      const done = () => {
        ghost.remove();
        letGo();
      };
      const back = home && animate(ghost, [{}, { transform: `translate(${home.left - now.left}px, ${home.top - now.top}px)` }], { duration: 240, easing: EASE });
      if (back) back.onfinish = done;
      else done();
    };

    const down = (e: PointerEvent) => {
      swallowClick = false;
      if (drag || press || e.button > 0) return;
      const el = (e.target as Element).closest<HTMLElement>("[data-item]");
      if (!el) return;
      const mouse = e.pointerType === "mouse";
      press = { id: el.dataset.item!, x: e.clientX, y: e.clientY, pointer: e.pointerId, el, mouse };
      if (!mouse) press.hold = setTimeout(pick, HOLD_MS);
      // On the element itself: its touches keep coming here even once it has left the page.
      el.addEventListener("touchmove", (t) => drag && t.cancelable && t.preventDefault(), { passive: false });
    };
    const move = (e: PointerEvent) => {
      if (drag) {
        drag.tilt = drag.tilt * 0.7 + (e.clientX - drag.x) * 0.5;
        drag.x = e.clientX;
        drag.y = e.clientY;
        place();
        return;
      }
      if (!press) return;
      const far = Math.hypot(e.clientX - press.x, e.clientY - press.y);
      if (press.mouse && far > 5) pick();
      else if (!press.mouse && far > SLOP_PX) stop();
    };
    const up = () => {
      const day = drag?.over?.getAttribute("data-day") ?? null;
      const was = stop();
      if (!was) return;
      if (day === null) return goBack(was);
      remember();
      const mine = pending.current as Pending;
      mine.moved = was.id;
      mine.ghost = was.ghost;
      mine.rects.set(was.id, was.ghost.getBoundingClientRect());
      const stored = latest.current.drop(was.id, day);
      if (!stored) {
        pending.current = null;
        return goBack(was);
      }
      // `settle` normally takes over as soon as the new days are on screen.
      void stored
        .catch(() => undefined)
        .then(() =>
          setTimeout(() => {
            if (pending.current !== mine) return;
            pending.current = null;
            goBack(was);
          }, 400),
        );
    };
    const cancel = () => {
      const was = stop();
      if (was) goBack(was);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancel();
    };
    const click = (e: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const menu = (e: Event) => {
      if ((e.target as Element).closest("[data-item]")) e.preventDefault();
    };

    area.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    area.addEventListener("click", click, true);
    area.addEventListener("contextmenu", menu);
    return () => {
      stop()?.ghost.remove();
      area.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      area.removeEventListener("click", click, true);
      area.removeEventListener("contextmenu", menu);
    };
  }, [remember]);

  return { root, remember };
}
