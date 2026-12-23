/** On this phone, the offer to visit the app was taken or declined (Dexie `meta`, never synced). */
export const TOUR_KEY = "tour:seen";

/** The Guided Tour, page by page. `tab` is the tab it points at, from 0; null points at nothing. */
export const STEPS = [
  { id: "workout", path: "/workout", tab: 0 },
  { id: "gym", path: "/workout", tab: 0 },
  { id: "program", path: "/program", tab: 1 },
  { id: "history", path: "/history", tab: 2 },
  { id: "progress", path: "/progress", tab: 3 },
  { id: "offline", path: "/workout", tab: null },
] as const;

export type StepId = (typeof STEPS)[number]["id"];

/** The step lives in the address, so a reload in the middle comes back to it. */
export const tourPath = (index: number) => `${STEPS[index]!.path}?tour=${index + 1}`;

/** The index of the step an address asks for, or null when there is no tour to show. */
export function stepOf(pathname: string, search: string): number | null {
  const index = Number(new URLSearchParams(search).get("tour")) - 1;
  return STEPS[index]?.path === pathname ? index : null;
}
