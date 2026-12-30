/**
 * The still chart's layout, without the screen: which parts a song has, the
 * order they're played in, and how they fill the columns
 * (docs/roadmap/PROPRESENTER_AND_BAND_CHARTS.md). The drawing, and measuring
 * the text, is `StillChart`.
 */

import type { BandSong } from "@/lib/band/protocol";
import { alignRewordedSlides, type PlacedChord } from "@/lib/chords/chart";
import { parseSectionTag, sectionLabel, type ParsedSection, type SectionType } from "@/lib/parseSong";
import { isBlankSlide } from "@/lib/slideSequence";

export interface StillLine {
  text: string;
  chords: PlacedChord[];
  /** A chord-only run played inside the part (an interlude): its name. */
  heading?: string;
}

/** A part of the song, written once however often it's played. */
export interface StillPart {
  /** Empty in a song whose slides aren't named. */
  label: string;
  short: string;
  lines: StillLine[];
}

export interface StillSong {
  parts: StillPart[];
  /** Which part is played when. */
  order: number[];
  /** The order can be read: its parts have names. */
  named: boolean;
  /** Where each slide is: its place in the order, and its first line in that
   * part. Null for a slide with nothing to read. */
  slides: ({ at: number; line: number } | null)[];
}

const SHORT: Record<SectionType, string> = {
  verse: "V",
  chorus: "C",
  "pre-chorus": "P",
  bridge: "B",
  tag: "T",
  intro: "Intro",
  outro: "Outro",
  instrumental: "Inst",
  other: "Other",
};

const shortSection = (s: ParsedSection) => (s.type === "verse" || s.number > 1 ? `${SHORT[s.type]}${s.number}` : SHORT[s.type]);
const sectionKey = (s: ParsedSection) => `${s.type}:${s.number}`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** How many slides in, a run of slides starts over (its length: it doesn't). */
function period(words: string[]): number {
  for (let p = 1; p < words.length; p++) {
    if (words.length % p === 0 && words.every((w, i) => w === words[i % p])) return p;
  }
  return words.length;
}

/**
 * Where a run of one section's slides starts over: "C, C" arrives as one run.
 * A section that's played on its own elsewhere says how long it is; one that
 * isn't counts as repeated only from two slides up, as a slide sung twice is
 * usually written that way in the song.
 */
function unitLength(run: string[], runsOfSection: string[][]): number {
  const shortest = runsOfSection.reduce((a, b) => (b.length < a.length ? b : a));
  const p = period(shortest);
  const unit = p >= 2 ? p : shortest.length;
  if (run.length % unit === 0 && run.every((w, i) => w === shortest[i % unit])) return unit;
  const own = period(run);
  return own >= 2 ? own : run.length;
}

export function stillSong(song: Pick<BandSong, "slides" | "chart">, showChords: boolean): StillSong {
  const { slides, chart } = song;
  const aligned = chart
    ? alignRewordedSlides(chart, slides)
    : slides.map((s) => ({ lines: s.lyrics.split("\n").map((text) => ({ text, chords: [] as PlacedChord[] })), after: [] }));

  // Whether the chart writes these words out more than once, so that they can
  // have other chords the second time. If not, a difference is only the
  // matching of slides to chart taking one line for another just like it.
  const letters = (texts: string[]) => texts.join(" ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const written = (chart?.sections ?? []).map((s) => letters(s.stanzas.flat().map((l) => l.text)));
  const writtenTwice = (lines: StillLine[]) => {
    const words = letters(lines.map((l) => l.text));
    return written.filter((w) => w.includes(words)).length > 1;
  };

  const parts: (StillPart & { section: string; words: string; exact: string })[] = [];
  const order: number[] = [];
  const at: StillSong["slides"] = slides.map(() => null);

  const play = (section: string, label: string, short: string, lines: StillLine[]): number => {
    // With no name to say what comes when, a part is written out each time.
    if (!label) return order.push(parts.push({ section, label, short, lines, words: "", exact: "" }) - 1) - 1;
    const words = JSON.stringify(lines.map((l) => [l.text, l.heading]));
    const exact = JSON.stringify(lines);
    const chorded = (ls: StillLine[]) => ls.some((l) => l.chords.length > 0);
    const same = parts.filter((p) => p.section === section);
    let i = parts.findIndex((p) => p.section === section && p.exact === exact);
    // A chart often leaves the chords off a part it has already written.
    if (i < 0) i = parts.findIndex((p) => p.section === section && p.words === words && (!chorded(lines) || !chorded(p.lines) || !writtenTwice(lines)));
    if (i >= 0) {
      if (chorded(lines) && !chorded(parts[i]!.lines)) Object.assign(parts[i]!, { lines, words, exact });
    } else {
      // Played differently this time: its own part, marked so the order says which.
      const mark = "*".repeat(same.length);
      i = parts.push({ section, label: label + mark, short: short + mark, lines, words, exact }) - 1;
    }
    return order.push(i) - 1;
  };
  const runLines = (run: { lines: StillLine[] }): StillLine[] => run.lines.map(({ text, chords }) => ({ text, chords }));

  // Runs of one section's slides.
  const runs: { section: ParsedSection; from: number; to: number }[] = [];
  slides.forEach((s, i) => {
    const last = runs[runs.length - 1];
    if (last && sectionKey(last.section) === sectionKey(s.section)) last.to = i + 1;
    else runs.push({ section: s.section, from: i, to: i + 1 });
  });
  const wordsOf = (r: { from: number; to: number }) => slides.slice(r.from, r.to).map((s) => s.lyrics);

  for (const run of runs) {
    const key = sectionKey(run.section);
    const blank = isBlankSlide(run);
    // Slides nobody named are all one "section": each is its own part.
    const unnamed = run.section.type === "other";
    const unit = blank || unnamed ? 1 : unitLength(wordsOf(run), runs.filter((r) => sectionKey(r.section) === key).map(wordsOf));
    const own = <T extends { label: string }>(after: T[]) => after.filter((r) => !blank && sectionKey(parseSectionTag(r.label)) === key && !unnamed);
    for (let from = run.from; from < run.to; from += unit) {
      const to = from + unit;
      if (!blank) {
        const lines: StillLine[] = [];
        const starts: number[] = [];
        for (let i = from; i < to; i++) {
          starts.push(lines.length);
          lines.push(...aligned[i]!.lines);
          // Played before the part is over: it stays where it's played.
          if (showChords && i < to - 1) {
            for (const r of aligned[i]!.after) lines.push(...runLines(r).map((l, j) => (j === 0 ? { ...l, heading: r.label } : l)));
          }
        }
        // Chords written under its last line belong to it.
        if (showChords) for (const r of own(aligned[to - 1]!.after)) lines.push(...runLines(r));
        const place = play(key, unnamed ? "" : capital(sectionLabel(run.section)), unnamed ? "" : shortSection(run.section), lines);
        starts.forEach((line, j) => (at[from + j] = { at: place, line }));
      }
      if (!showChords) continue;
      const mine = own(aligned[to - 1]!.after);
      for (const r of aligned[to - 1]!.after) {
        if (mine.includes(r)) continue;
        // Chords before a section's first words carry its name, and aren't it.
        const label = SUNG.has(parseSectionTag(r.label).type) || !r.label ? (blank ? "Intro" : "Instrumental") : r.label;
        const place = play(`run:${label}`, label, shortRun(label), runLines(r));
        // The song's opening slide is its intro.
        if (blank && at[from] === null) at[from] = { at: place, line: 0 };
      }
    }
  }
  const named = slides.some((s) => s.section.type !== "other");
  return { parts: parts.map(({ label, short, lines }) => ({ label, short, lines })), order, named, slides: at };
}

const SUNG = new Set<SectionType>(["verse", "chorus", "pre-chorus", "bridge", "tag"]);

const shortRun = (label: string) => (/^inst/i.test(label) ? "Inst" : label.length <= 6 ? label : /^turn/i.test(label) ? "Turn" : /^inter/i.test(label) ? "Inter" : label.slice(0, 5));

// --- Filling the columns ----------------------------------------------------------

/** A part's heights as drawn: its name, then each line. */
export interface PartSize {
  head: number;
  lines: number[];
}

/** A part, or for one taller than the page, the lines of it that fit. */
export interface Piece {
  part: number;
  from: number;
  to: number;
}

/** Columns of parts. */
export type Page = Piece[][];

/** Fill pages column by column. A part is never split, unless no column could hold it. */
export function packParts(sizes: PartSize[], height: number, columns: number, gap: number): Page[] {
  const cols: Piece[][] = [[]];
  let used = 0;
  const next = () => {
    cols.push([]);
    used = 0;
  };
  const put = (piece: Piece, h: number) => {
    cols[cols.length - 1]!.push(piece);
    used += h + gap;
  };
  sizes.forEach((s, part) => {
    const whole = s.head + s.lines.reduce((a, b) => a + b, 0);
    if (whole <= height || height <= 0) {
      if (used > 0 && used + whole > height && height > 0) next();
      return put({ part, from: 0, to: s.lines.length }, whole);
    }
    if (used > 0) next();
    let from = 0;
    while (from < s.lines.length) {
      let to = from;
      let h = s.head;
      while (to < s.lines.length && (to === from || h + s.lines[to]! <= height)) h += s.lines[to++]!;
      put({ part, from, to }, h);
      from = to;
      if (from < s.lines.length) next();
    }
  });
  const pages: Page[] = [];
  for (let i = 0; i < cols.length; i += columns) pages.push(cols.slice(i, i + columns));
  return pages;
}

export interface Fit {
  /** Text size, px. */
  size: number;
  columns: number;
  pages: Page[];
}

/** Between the columns, and between parts, in text sizes. */
export const COLUMN_GAP = 1.5;
export const PART_GAP = 0.9;
const MOST_COLUMNS = 5;

/**
 * The fewest pages, then the largest text with the fewest lines broken in
 * two. `natural`: each line's width unbroken, for text one pixel high.
 */
export function fitParts({
  width,
  height,
  smallest,
  largest,
  natural,
  measure,
}: {
  width: number;
  height: number;
  smallest: number;
  largest: number;
  natural: number[];
  measure: (columnWidth: number, size: number) => PartSize[];
}): Fit {
  const columnWidth = (columns: number, size: number) => (width - (columns - 1) * COLUMN_GAP * size) / columns;
  const at = (columns: number, size: number) => packParts(measure(columnWidth(columns, size), size), height, columns, PART_GAP * size);

  // A column narrower than this breaks nearly every line.
  const columns = Array.from({ length: MOST_COLUMNS }, (_, i) => i + 1).filter((c) => c === 1 || columnWidth(c, smallest) >= smallest * 12);
  const least = columns.map((c) => at(c, smallest).length);
  const fewest = Math.min(...least);

  let best: (Fit & { score: number }) | null = null;
  const consider = (c: number, size: number) => {
    const pages = at(c, size);
    if (pages.length > fewest) return;
    const w = columnWidth(c, size);
    const broken = natural.length ? natural.filter((n) => n * size > w).length / natural.length : 0;
    const score = size * (1 - broken);
    if (!best || score > best.score + 0.01) best = { size, columns: c, pages, score };
  };
  columns.forEach((c, i) => {
    if (least[i]! > fewest) return;
    let lo = smallest;
    let hi = largest;
    if (at(c, hi).length <= fewest) lo = hi;
    while (hi - lo > 0.5) {
      const mid = (lo + hi) / 2;
      if (at(c, mid).length <= fewest) lo = mid;
      else hi = mid;
    }
    consider(c, lo);
    // The largest that breaks no line.
    const widest = Math.max(0, ...natural);
    const whole = width / (c * widest + (c - 1) * COLUMN_GAP);
    if (widest > 0 && whole >= smallest && whole < lo) consider(c, whole);
  });
  const { size, columns: c, pages } = best ?? { size: smallest, columns: 1, pages: at(1, smallest) };
  return { size, columns: c, pages };
}

/** The page a line of a part is on. */
export function pageOf(pages: Page[], place: { part: number; line: number }): number {
  const i = pages.findIndex((p) => p.flat().some((x) => x.part === place.part && place.line >= x.from && (place.line < x.to || x.from === x.to)));
  return Math.max(0, i);
}
