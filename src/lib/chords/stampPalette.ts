/**
 * The chord palette under the words, and when a tap writes a chord.
 *
 * The seven numbered chords of the key sit on the bottom row. A chord the
 * song already uses joins the column of its scale degree (a sus, a 7th, a
 * slash) or, if its root is between two degrees, a column of its own.
 * Tapping the chord that is already in effect moves to the next word without
 * writing it again, except once at the start of a line or a section.
 */

import { KEY_COLORS, UNKNOWN_KEY_COLOR } from "@/lib/chords/keyColor";
import {
  isNashvilleToken,
  parseChord,
  semitonesBetween,
  transposeChord,
  type Chord,
} from "@/lib/chords/chord";

const MAJOR_IN_C = ["C", "Dm", "Em", "F", "G", "Am", "Bdim"];
const MINOR_IN_AM = ["Am", "Bdim", "C", "Dm", "Em", "F", "G"];

export interface PaletteColumn {
  /** 1–7 for a scale degree; null for a chord between them. */
  degree: number | null;
  /** The chord on the bottom of the column. */
  basic: string;
  /** Modifications, simplest first (drawn just above the basic chord). */
  alts: string[];
}

export interface StampWord {
  chord: string | null;
  /** A line or section starts at this word. */
  breakBefore: "none" | "line" | "section";
}

/** The seven steps, written as numbers, for a song that has no key yet. A
 * bare number takes its key's own chord (2 is minor in a major key, major in
 * a minor one), the way a keyed chart writes them, so a key chosen later,
 * major or minor, spells each one right. */
export const NUMBER_CHORDS = ["1", "2", "3", "4", "5", "6", "7"];

/** The seven numbers, plus any chord already used that is not one of them. */
export function numberColumns(used: string[] = []): PaletteColumn[] {
  const columns: PaletteColumn[] = NUMBER_CHORDS.map((basic, i) => ({ degree: i + 1, basic, alts: [] }));
  const seen = new Set(NUMBER_CHORDS);
  for (const raw of used) {
    for (const part of raw.split(/\s+/).filter(Boolean)) {
      if (seen.has(part)) continue;
      seen.add(part);
      const degree = nashvilleDegree(part);
      if (degree) columns[degree - 1]!.alts.push(part);
      else columns.push({ degree: null, basic: part, alts: [] });
    }
  }
  for (const column of columns) {
    column.alts.sort((a, b) => simplicity(a) - simplicity(b) || a.localeCompare(b));
  }
  columns.sort((a, b) => numberPitch(a.basic) - numberPitch(b.basic) || (a.degree ?? 99) - (b.degree ?? 99));
  return columns;
}

function nashvilleDegree(symbol: string): number | null {
  const trimmed = symbol.trim();
  if (!isNashvilleToken(trimmed) || /^[b#♭♯]/.test(trimmed)) return null;
  const m = /^([1-7])/.exec(trimmed);
  return m ? Number(m[1]) : null;
}

function numberPitch(symbol: string): number {
  const m = /^([b#♭♯]?)([1-7])/.exec(symbol.trim());
  if (!m) return 99;
  const offsets = [0, 0, 2, 4, 5, 7, 9, 11];
  let pc = offsets[Number(m[2])]!;
  if (m[1] === "b" || m[1] === "♭") pc -= 1;
  if (m[1] === "#" || m[1] === "♯") pc += 1;
  return (pc + 12) % 12;
}

/** The seven chords of the key, numbered 1 to 7. A missing key is G. */
export function numberedChords(key: string | null | undefined): string[] {
  const effective = key && parseChord(key) ? key : "G";
  const parsed = parseChord(effective)!;
  const minor = isMinor(parsed);
  const from = minor ? "Am" : "C";
  const row = minor ? MINOR_IN_AM : MAJOR_IN_C;
  const steps = semitonesBetween(from, effective) ?? 0;
  return row.map((chord) => transposeChord(chord, steps, effective));
}

/** Colour of a chord, one hue per root (C red, G blue, …). */
const DEGREE_PITCH = [0, 0, 2, 4, 5, 7, 9, 11];

export function chordColor(symbol: string): string {
  const token = symbol.split(/\s+/)[0] ?? symbol;
  const parsed = parseChord(token);
  if (parsed) return KEY_COLORS[parsed.root]!;
  const degree = nashvilleDegree(token);
  return degree ? KEY_COLORS[DEGREE_PITCH[degree]!]! : UNKNOWN_KEY_COLOR;
}

/**
 * Columns left to right around the key. `used` is every chord already in
 * the song; each is added above its degree, or between two degrees.
 */
export function paletteColumns(key: string | null | undefined, used: string[]): PaletteColumn[] {
  const basics = numberedChords(key);
  const tonic = parseChord(key && parseChord(key) ? key : "G")!;
  const degreePc = basics.map((chord) => parseChord(chord)!.root);
  const columns: { pc: number; degree: number | null; basic: string; alts: string[] }[] = basics.map(
    (basic, i) => ({ pc: degreePc[i]!, degree: i + 1, basic, alts: [] }),
  );
  const seen = new Set(basics.map(identity));

  for (const raw of used) {
    for (const part of raw.split(/\s+/).filter(Boolean)) {
      const parsed = parseChord(part);
      if (!parsed) continue;
      const id = identity(part);
      if (seen.has(id)) continue;
      seen.add(id);
      const symbol = transposeChord(part, 0, key || "G");
      const degree = degreePc.indexOf(parsed.root);
      if (degree >= 0) {
        columns[degree]!.alts.push(symbol);
      } else {
        let column = columns.find((c) => c.degree === null && c.pc === parsed.root);
        if (!column) {
          column = { pc: parsed.root, degree: null, basic: symbol, alts: [] };
          columns.push(column);
        } else if (simplicity(symbol) < simplicity(column.basic)) {
          column.alts.push(column.basic);
          column.basic = symbol;
        } else {
          column.alts.push(symbol);
        }
      }
    }
  }

  for (const column of columns) {
    column.alts.sort((a, b) => simplicity(a) - simplicity(b));
  }
  const order = (pc: number) => (pc - tonic.root + 12) % 12;
  columns.sort((a, b) => order(a.pc) - order(b.pc) || (a.degree ?? 99) - (b.degree ?? 99));
  return columns.map(({ degree, basic, alts }) => ({ degree, basic, alts }));
}

/**
 * Whether this tap writes `chord` on the word. The same chord tapped again
 * only moves on, unless the word already holds a different chord, or it is
 * the first word of a line or a section (one repeat there, so the line shows it).
 */
export function shouldStamp(holding: string | null, word: StampWord | undefined, chord: string): boolean {
  if (!word) return false;
  if (word.chord && !sameChord(word.chord, chord)) return true;
  if (word.chord && sameChord(word.chord, chord)) return false;
  if (!holding || !sameChord(holding, chord)) return true;
  return word.breakBefore !== "none";
}

function isMinor(chord: Chord): boolean {
  return /^(m(?!aj)|min|-)/.test(chord.suffix);
}

function identity(symbol: string): string {
  const parsed = parseChord(symbol);
  if (!parsed) return symbol.trim();
  return `${parsed.root}:${parsed.suffix.toLowerCase()}:${parsed.bass ?? ""}`;
}

function sameChord(a: string, b: string): boolean {
  const parts = (s: string) => s.trim().split(/\s+/).filter(Boolean).map(identity);
  const left = parts(a);
  const right = parts(b);
  return left.length === right.length && left.every((id, i) => id === right[i]);
}

/** Lower sits closer to the plain chord. */
function simplicity(symbol: string): number {
  const parsed = parseChord(symbol);
  const suffix = (parsed ? parsed.suffix : symbol.replace(/^[b#♭♯]?[1-7]/, "")).toLowerCase();
  const bass = parsed ? parsed.bass != null : symbol.includes("/");
  let score = suffix === "" || suffix === "m" || suffix === "dim" ? 0 : suffix.includes("sus") ? 8 : /^(m?7|maj7)$/.test(suffix) ? 12 : 16 + suffix.length;
  if (bass) score += 40;
  return score;
}
