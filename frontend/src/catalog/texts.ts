/** The lines in the interface language, else in the other one. */
export function inLanguage(texts: { en?: string[]; fr?: string[] } | undefined, language: string): string[] {
  const own = language === "en" ? texts?.en : texts?.fr;
  const other = language === "en" ? texts?.fr : texts?.en;
  return own && own.length > 0 ? own : (other ?? []);
}

/** A YouTube search for an Exercise name. Only ever a link: nothing is sent until it is tapped. */
export function videoSearchUrl(name: string): string {
  return `https://www.youtube.com/results?${new URLSearchParams({ search_query: name }).toString()}`;
}
