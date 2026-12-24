/**
 * Finds the help articles that fit what someone typed, as they type it. Runs
 * in the reader's browser: nothing typed is sent anywhere.
 *
 * A word can match an article's title, its `words` (what people call the
 * thing), its folded parts' titles, its summary or its text, in that order of
 * worth. The start of a word
 * is enough, and one wrong letter is forgiven in a word of four or more.
 */

export interface HelpEntry {
  slug: string;
  title: string;
  /** The left tab it's under. */
  tab: string;
  summary: string;
  words: string;
  /** The titles of its folded parts. */
  answers: string;
  text: string;
}

const COMMON = new Set(
  "a an the and or for of to in on at is are be do does did can could how what where when why which who i im my me we our you your it its this that these there with from if get got want need please app church slides by".split(" "),
);

/** "The slides won't change" is a problem, and the articles that fix one say so
 * in their `words`. */
const TROUBLE = new Set("wont cant doesnt isnt arent not".split(" "));

const WORTH = { title: 8, words: 5, answers: 4, summary: 3, text: 1 } as const;
type Field = keyof typeof WORTH;
const FIELDS = Object.keys(WORTH) as Field[];

/** Lower-case words, without accents or apostrophes; "Wi-Fi" is one word. */
export function wordsOf(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}|['’]/gu, "")
    .toLowerCase()
    .replace(/\bwi[- ]fi\b/g, "wifi")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Whether one added, missing, changed or swapped letter turns a into b. */
export function oneLetterOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const restA = a.slice(i);
  const restB = b.slice(i);
  return (
    restA.slice(1) === restB.slice(1) ||
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2))
  );
}

/** How well a typed word matches a word in an article, from 0 to 1. */
function closeness(typed: string, word: string): number {
  if (typed === word) return 1;
  if (typed.length > 1 && word.startsWith(typed)) return 0.8;
  // "songs" finds "song", "projecting" finds "projector".
  const stem = typed.replace(/(?:ing|ed|es|s)$/, "");
  if (stem.length > 2 && stem !== typed && word.startsWith(stem)) return 0.7;
  // The first letter is nearly always right, and asking for it keeps
  // "hand" from finding "band".
  if (typed.length >= 4 && typed[0] === word[0] && (oneLetterOff(typed, word) || oneLetterOff(typed, word.slice(0, typed.length)))) return 0.4;
  // "announcments": a plural with a wrong letter.
  if (stem.length >= 6 && stem !== typed && oneLetterOff(stem, word)) return 0.35;
  return 0;
}

/** A search over these articles: call the result with what's typed. */
export function helpSearch(entries: HelpEntry[]): (typed: string, limit?: number) => HelpEntry[] {
  const index = entries.map((entry) => ({
    entry,
    fields: FIELDS.map((f) => ({ worth: WORTH[f], words: [...new Set(wordsOf(entry[f]))] })),
  }));
  return (typed, limit = 6) => {
    const all = wordsOf(typed).map((w) => (TROUBLE.has(w) ? "problem" : w));
    const telling = all.filter((w) => !COMMON.has(w));
    // "church" or "how do" on their own still deserve an answer.
    const asked = telling.length ? telling : all;
    if (!asked.length) return [];
    const scores = index.map(() => ({ total: 0, matched: 0 }));
    for (const word of asked) {
      const each = index.map(({ fields }) =>
        Math.max(...fields.map((f) => f.worth * Math.max(0, ...f.words.map((w) => closeness(word, w))))),
      );
      // A word nearly every article has ("song") says little about which.
      const found = each.filter((s) => s > 0).length;
      const rarity = 1 / Math.sqrt(Math.max(1, found));
      each.forEach((s, i) => {
        if (s > 0) {
          scores[i]!.total += s * rarity;
          scores[i]!.matched += 1;
        }
      });
    }
    return index
      .map(({ entry }, i) => ({ entry, ...scores[i]! }))
      .filter((r) => r.matched * 2 >= asked.length && r.matched > 0)
      .map((r) => ({ entry: r.entry, score: (r.total * r.matched) / asked.length }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((r) => r.entry);
  };
}
