/** Quick tags on an Exercise's note, one tap each. The names are stored, so never rename one. */
export const NOTE_TAGS = ["pain", "technique", "easy", "hard", "tired"] as const;

/** The server's bound on any note. */
export const MAX_NOTE = 2000;

/** How far back a pain reminder looks, and how many times it takes to show one. */
export const PAIN_WINDOW = 5;
export const PAIN_MIN = 2;
