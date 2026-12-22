import type { TFunction } from "i18next";
import { NOTE_TAGS } from "./tags";

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

/** "12 déc.": a calendar day, whatever the phone's timezone. */
export function shortDay(day: string, language: string): string {
  return new Intl.DateTimeFormat(language, { day: "numeric", month: "short", timeZone: "UTC" }).format(utc(day));
}

/** "samedi 12 décembre 2026". */
export function longDay(day: string, language: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: "full", timeZone: "UTC" }).format(utc(day));
}

/** A tag's name; one written by a newer version of the app shows as stored. */
export function tagName(tag: string, t: TFunction): string {
  return (NOTE_TAGS as readonly string[]).includes(tag) ? t(`notes.tag.${tag}`) : tag;
}
