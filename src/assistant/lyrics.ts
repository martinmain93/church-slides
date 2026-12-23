/**
 * Fixing a song's words from its source, never from memory
 * (docs/roadmap/ASSISTANT_NEXT.md, section 6).
 *
 * Two halves: small edits (find and replace, so fixing one word doesn't mean
 * writing the whole song out again), and a check, in code rather than on the
 * model's word, that what an edit adds is written somewhere: on the sheet,
 * in what the person typed, or already in the song.
 */

export interface TextEdit {
  find: string;
  replace: string;
  /** Change every place it appears, not just the one. */
  all?: boolean;
}

/** Some lines before and after, for the panel to show. */
export interface LineChange {
  before: string;
  after: string;
}

const lf = (s: string) => s.replace(/\r\n?/g, "\n");

/** `find` as a pattern that forgives curly quotes and spacing within a line. */
function loosely(find: string): RegExp {
  const parts = find.split(/([ \t]+|['\u2018\u2019]|["\u201c\u201d])/).map((p) => {
    if (/^[ \t]+$/.test(p)) return "[ \\t]+";
    if (/^['\u2018\u2019]$/.test(p)) return "['\u2018\u2019]";
    if (/^["\u201c\u201d]$/.test(p)) return '["\u201c\u201d]';
    return p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });
  return new RegExp(parts.join(""), "g");
}

/** A song's words are never near this long. */
const MAX_WORDS = 100_000;

/** Make each edit in turn. Throws a message for the model when one can't be
 * placed; then none of them count. */
export function applyEdits(body: string, edits: readonly TextEdit[]): string {
  let text = lf(body);
  edits.forEach((e, i) => {
    const find = lf(e.find);
    const n = `Edit ${i + 1}`;
    if (!find.trim()) throw new Error(`${n}: say what to find.`);
    const exact = text.split(find).length - 1;
    const pattern = loosely(find);
    const count = exact || (text.match(pattern)?.length ?? 0);
    if (!count) throw new Error(`${n}: "${find.slice(0, 80)}" isn't in the song's words. Read them again (get_song) and copy the text exactly. Nothing was changed.`);
    if (count > 1 && !e.all) {
      throw new Error(`${n}: "${find.slice(0, 80)}" is there ${count} times. Include more of the text around it, or pass all: true to change every one. Nothing was changed.`);
    }
    const put = lf(e.replace);
    // (Each edit can multiply the last one's work: stopped well before it
    // fills the memory.)
    if (text.length + count * (put.length - (exact ? find.length : 0)) > MAX_WORDS) throw new Error(`${n}: that would make the words far too long. Nothing was changed.`);
    text = exact ? text.split(find).join(put) : text.replace(pattern, () => put);
  });
  return text;
}

/** What differs between two versions, as runs of lines. */
export function lineChanges(before: string, after: string): LineChange[] {
  let a = lf(before).split("\n");
  let b = lf(after).split("\n");
  // Only what lies between the first and last difference.
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  a = a.slice(same);
  b = b.slice(same);
  while (a.length && b.length && a[a.length - 1] === b[b.length - 1]) {
    a.pop();
    b.pop();
  }
  // (Far longer than any song: not worth lining up.)
  if (a.length * b.length > 1_000_000) return [{ before: `${a.length} lines`, after: `${b.length} lines` }];
  // Longest common run of lines, from the end back.
  const len = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      len[i]![j] = a[i] === b[j] ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!);
    }
  }
  const out: LineChange[] = [];
  let gone: string[] = [];
  let added: string[] = [];
  const flush = () => {
    const x = gone.join("\n").trim();
    const y = added.join("\n").trim();
    if (x || y) out.push({ before: x, after: y });
    gone = [];
    added = [];
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      flush();
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && len[i + 1]![j]! >= len[i]![j + 1]!)) gone.push(a[i++]!);
    else added.push(b[j++]!);
  }
  flush();
  return out;
}

/** Letters and digits only, accents folded: a word split for its notes
 * ("de - scend") or its chords reads the same as the whole word. */
const letters = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/ß/g, "ss")
    .replace(/[^\p{L}\p{N}]+/gu, "");

const wordsOf = (s: string) =>
  s
    .replace(/['\u2018\u2019]/g, "")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .map(letters)
    .filter(Boolean);

const CHORD = /^[A-G][#b]?(?:maj|min|m|M|sus|add|dim|aug|\+|°|\d|\(|\)|[#b])*(?:\/[A-G][#b]?)?$/;

/** A line without the chords written in it ("[G]Morning [C]breaks"). Only
 * chords: other words in brackets are still words. */
const withoutInline = (line: string) => line.replace(/\[([^\]\n]{0,40})\]/g, (all, in_: string) => (CHORD.test(in_.trim()) ? "" : all));

/** A row of chords and bar lines, with no words. */
function chordRow(line: string): boolean {
  const t = line.trim().split(/\s+/);
  return !!t[0] && t.every((w) => CHORD.test(w) || /^[|/.\-:%]+$/.test(w));
}

/** A sheet's text without its chords, which sit between and inside words. */
function withoutChords(text: string): string {
  return lf(text)
    .replace(/\[[^\]\n]{0,40}\]/g, "")
    .split("\n")
    .filter((l) => !chordRow(l))
    .join("\n");
}

/** The same, but other words in brackets ("[All] We will sing") kept. */
const withoutOnlyChords = (text: string): string =>
  lf(text)
    .split("\n")
    .filter((l) => !/^\s*\[[^\]]*\]\s*$/.test(l) && !chordRow(l))
    .map(withoutInline)
    .join("\n");

/** One letter wrong, missing, extra or swapped (two in a long word). */
function near(a: string, b: string): boolean {
  const most = Math.min(a.length, b.length) >= 8 ? 2 : 1;
  if (a.length > 40) return false;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > most) return false;
  let two: number[] = [];
  let one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(one[j]! + 1, row[j - 1]! + 1, one[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, two[j - 2]! + 1);
      row.push(d);
    }
    two = one;
    one = row;
  }
  return one[b.length]! <= most;
}

/** A source is read this far: many times the longest song. */
const MAX_SOURCE = 40_000;

export interface Unfound {
  line: string;
  /** The words no source has; empty when it's the line as a whole. */
  words: string[];
}

/**
 * The lines of `body` that no source backs up. A line is fine when a source
 * has its letters in that order (however it was broken up), or when each of
 * its words is in one, near enough (a letter misread), and a longer line's
 * words mostly follow each other there too: common words picked from all over
 * a song aren't a line of it. Lines already in the song (`now`) aren't new.
 * `elsewhere`: other songs, whose lines count only whole. A long job reads
 * many, and between them they have most words.
 */
export function unfoundLines(body: string, sources: readonly string[], now = "", elsewhere: readonly string[] = []): Unfound[] {
  const there = new Set(lf(now).split("\n").map((l) => l.trim()));
  const read = sources.map((s) => s.slice(0, MAX_SOURCE)).filter((s) => s.trim()).flatMap((s) => [...new Set([withoutChords(s), withoutOnlyChords(s)])]).map((s) => ({ run: letters(s), words: wordsOf(s) }));
  const others = elsewhere.map((s) => letters(withoutChords(s.slice(0, MAX_SOURCE))));
  const known = new Set(read.flatMap((r) => r.words));
  const has = (run: string) => read.some((r) => r.run.includes(run));
  /** A word as a source spells it (a letter misread there), or null. */
  const checked = new Map<string, string | null>();
  const spelt = (w: string) => {
    let as = checked.get(w);
    if (as === undefined) {
      as = known.has(w) || (w.length >= 4 && has(w)) ? w : ([...known].find((k) => near(w, k)) ?? null);
      checked.set(w, as);
    }
    return as;
  };
  const out: Unfound[] = [];
  for (const raw of lf(body).split("\n")) {
    if (there.has(raw.trim())) continue;
    const line = withoutInline(raw).trim();
    if (!line || /^\[[^\]]*\]$/.test(line) || chordRow(line) || has(letters(line)) || others.some((o) => o.includes(letters(line)))) continue;
    const words = wordsOf(line);
    const missing = words.filter((w) => spelt(w) === null);
    if (missing.length) {
      out.push({ line, words: [...new Set(missing)] });
      continue;
    }
    if (words.length < 5) continue;
    const pairs = words.slice(1).filter((w, i) => has(words[i]! + w) || has(spelt(words[i]!)! + spelt(w)!)).length;
    if (pairs < (words.length - 1) / 2) out.push({ line, words: [] });
  }
  return out;
}

/** How much of a song's words a new version keeps, 0 to 1: its words, each
 * counted once, however they were broken up ("de - scend"). */
export function wordsKept(before: string, after: string): number {
  const text = (body: string) => withoutChords(body.replace(/^[ \t]*\[[^\]\n]*\][ \t]*$/gm, ""));
  const all = [...new Set(wordsOf(text(before)))];
  const long = all.filter((w) => w.length > 3);
  const words = long.length ? long : all;
  if (!words.length) return 1;
  const run = letters(text(after));
  return words.filter((w) => run.includes(w)).length / words.length;
}

/** The parts of a song (its labelled sections, or between blank lines when it
 * has no labels: a blank line in a section only starts a slide) that a new version has
 * left out: a verse or chorus most of whose words are nowhere in it. Credits
 * and stray lines aren't parts of the song. */
export function sectionsGone(before: string, after: string): string[] {
  const label = /^[ \t]*\[[^\]\n]*\][ \t]*$/m;
  const text = lf(before);
  return text
    .split(label.test(text) ? label : /\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter((p) => p.split("\n").length > 1 && wordsOf(withoutChords(p)).length >= 6 && !/©|\bccli\b|\bcopyright\b|\ball rights\b/i.test(p) && wordsKept(p, after) < 0.5);
}

/** What the model is told when words it wrote have no source. */
export function unfoundMessage(found: readonly Unfound[]): string {
  const lines = found.slice(0, 6).map((u) => `- "${u.line.slice(0, 100)}"${u.words.length ? ` (${u.words.slice(0, 6).join(", ")})` : ""}`);
  return [
    "Error: not saved. These words aren't on the song's sheet, in what the person typed, or already in the song:",
    ...lines,
    ...(found.length > 6 ? [`- and ${found.length - 6} more lines`] : []),
    "Lyrics are never written from memory. If the song has a sheet, read it (get_source_text) and use its words. Otherwise leave the words as they are, tell the person which line you couldn't find, and ask them to type it or drop the sheet here.",
  ].join("\n");
}
