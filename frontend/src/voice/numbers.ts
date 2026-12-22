/**
 * Spoken numbers to digits. The phone's recogniser writes most numbers in digits already, but
 * small ones often come as words ("cinq reps"), and halves nearly always do.
 */

const FR: Record<string, number> = {
  zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
  vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, huitante: 80, nonante: 90,
};
const EN: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

export type VoiceLanguage = "fr" | "en";

/** Lower case, no accents, decimals with a dot, and one space between words. */
export function plain(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, " ")
    .replace(/(\d)[,.](\d)/g, "$1.$2")
    .replace(/(\d)\s*h\s*(?=\d)/g, "$1 ") // "80h5" for "80 5"
    .replace(/(\d)(?=[a-z@+×*])/g, "$1 ")
    .replace(/([a-z@+×*])(?=\d)/g, "$1 ")
    .replace(/-(?=[a-z])/g, " ")
    .replace(/[^a-z0-9.@+×*\- ]|\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The value of number words starting at `from`, and where they end. */
function readWords(words: string[], from: number, lang: VoiceLanguage): { value: number; end: number } | null {
  const table = lang === "fr" ? FR : EN;
  const hundred = lang === "fr" ? /^cents?$/ : /^hundred$/;
  const and = lang === "fr" ? "et" : "and";
  let total = 0;
  /** What the last word may still take: "vingt" takes 1-19, "deux" nothing but a hundred. */
  let room = Infinity;
  let i = from;
  for (; i < words.length; i++) {
    const word = words[i]!;
    if (hundred.test(word)) {
      if (total > 9 || (lang === "en" && total === 0)) break;
      total = Math.max(1, total) * 100;
      room = 100;
      continue;
    }
    // "vingt et un", "one hundred and five"; "et demi" is read by the caller.
    if (word === and && i > from && room > 1 && room !== Infinity && (table[words[i + 1] ?? ""] ?? 0) > 0) continue;
    const value = table[word];
    if (value === undefined) break;
    if (lang === "fr" && value === 20 && total % 100 === 4) {
      total += 76; // quatre-vingt
      room = 20;
      continue;
    }
    if (value >= room || (value === 0 && i > from)) break;
    total += value;
    // Soixante takes up to 19 in French (soixante-douze), like quatre-vingt; other tens a unit.
    room = value >= 20 ? (lang === "fr" && value === 60 ? 20 : 10) : lang === "fr" && value === 10 ? 10 : 1;
    if (room === 1 && total < 10 && hundred.test(words[i + 1] ?? "")) room = Infinity;
  }
  return i === from ? null : { value: total, end: i };
}

/** `text`, made `plain`, with every number written in digits: "quatre-vingt-deux et demi kilos" → "82.5 kilos". */
export function digits(text: string, lang: VoiceLanguage): string {
  const words = plain(text).split(" ");
  const out: string[] = [];
  const point = lang === "fr" ? /^(virgule|point)$/ : /^(point|comma)$/;
  for (let i = 0; i < words.length; ) {
    const word = words[i]!;
    const read = /^\d+(\.\d+)?$/.test(word) ? { value: Number(word), end: i + 1 } : readWords(words, i, lang);
    if (!read) {
      out.push(word);
      i++;
      continue;
    }
    let { value, end } = read;
    if (Number.isInteger(value)) {
      const rest = words.slice(end, end + 3).join(" ");
      const half = lang === "fr" ? /^et demie?\b/ : /^and a half\b/;
      if (half.test(rest)) {
        value += 0.5;
        end += lang === "fr" ? 2 : 3;
      } else if (point.test(words[end] ?? "")) {
        const next = words[end + 1] ?? "";
        const after = /^\d+$/.test(next) ? { value: Number(next), end: end + 2 } : readWords(words, end + 1, lang);
        if (after) {
          value = Number(`${value}.${after.value}`);
          end = after.end;
        }
      }
    }
    out.push(String(value));
    i = end;
  }
  return out.join(" ");
}
