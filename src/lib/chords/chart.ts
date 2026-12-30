/**
 * Chord charts: the band's copy of a song.
 *
 * A chart is stored beside the song (table `song_charts`), never inside
 * `body_text`: the lyrics the projector shows and the AI matches against stay
 * exactly as they are, and a song with no chart behaves as it always has.
 *
 * The chart does not have to agree with the song's slides line for line. The
 * band view finds each slide's words *inside* the chart's word stream (see
 * `alignSlide`), so a library song whose lyrics were typed with different
 * line breaks, a per-setlist edited slide, or a repeated chorus all still pick
 * up their chords.
 */

import { tokenize } from "@/lib/parseSong";
import { isMinorSuffix, parseChord, semitonesToKey, transposeChord, transposeKey } from "@/lib/chords/chord";

export const CHART_VERSION = 1;

/** A chord placed at a character offset into a line's text. */
export interface PlacedChord {
  pos: number;
  chord: string;
}

/** One line of a chart. `text` is empty for a chord-only (instrumental) line. */
export interface ChartLine {
  text: string;
  chords: PlacedChord[];
}

export interface ChartSection {
  /** The label as written in the source ("Verse 1", "Pre-Chorus", "Intro"). */
  label: string;
  /** Blank-line separated groups of lines — one slide's worth each. */
  stanzas: ChartLine[][];
}

export type ChordNotation = "letters" | "numbers";

export interface ChordChart {
  version: number;
  /** Written key, e.g. "G", "Bb", "F#m". Null when the source didn't say. */
  key: string | null;
  /** How this song's chords are shown. Absent means letter names. */
  notation?: ChordNotation | null;
  tempo: number | null;
  time: string | null;
  sections: ChartSection[];
}

export function emptyChart(): ChordChart {
  return { version: CHART_VERSION, key: null, tempo: null, time: null, sections: [] };
}

export function chartHasChords(chart: ChordChart): boolean {
  return chart.sections.some((s) => s.stanzas.some((st) => st.some((l) => l.chords.length > 0)));
}

/** How often the chart writes each chord, in its own key: 24 counts, root * 2
 * from C, and 1 more for a minor. What the listener compares the playing with. */
export function chordCounts(chart: ChordChart): number[] {
  const counts = new Array<number>(24).fill(0);
  for (const s of chart.sections)
    for (const line of s.stanzas.flat())
      for (const { chord } of line.chords) {
        const c = parseChord(chord.replace(/^\((.*)\)$/, "$1"));
        if (c) counts[c.root * 2 + (isMinorSuffix(c.suffix) ? 1 : 0)]! += 1;
      }
  return counts;
}

/** Parse a stored chart, or null for absent/malformed JSON. */
export function parseStoredChart(json: string | null | undefined): ChordChart | null {
  if (!json) return null;
  let c: unknown;
  try {
    c = JSON.parse(json);
  } catch {
    return null;
  }
  return chartFrom(c);
}

/** A chart from parsed JSON, keeping only what has the right shape: a chart
 * synced from another device (or a newer app) can't break a page. */
function chartFrom(raw: unknown): ChordChart | null {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as ChordChart).sections)) return null;
  const c = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const line = (l: unknown): ChartLine | null => {
    if (!l || typeof l !== "object") return null;
    const { text, chords } = l as Record<string, unknown>;
    return {
      text: typeof text === "string" ? text : "",
      chords: (Array.isArray(chords) ? chords : []).filter(
        (p): p is PlacedChord => !!p && typeof (p as PlacedChord).pos === "number" && typeof (p as PlacedChord).chord === "string",
      ),
    };
  };
  const sections = (c.sections as unknown[]).flatMap((s): ChartSection[] => {
    if (!s || typeof s !== "object") return [];
    const { label, stanzas } = s as Record<string, unknown>;
    return [
      {
        label: str(label) ?? "",
        stanzas: (Array.isArray(stanzas) ? stanzas : [])
          .filter(Array.isArray)
          .map((st: unknown[]) => st.map(line).filter((l): l is ChartLine => !!l)),
      },
    ];
  });
  return {
    version: typeof c.version === "number" ? c.version : CHART_VERSION,
    key: str(c.key),
    notation: c.notation === "numbers" || c.notation === "letters" ? c.notation : null,
    tempo: typeof c.tempo === "number" ? c.tempo : null,
    time: str(c.time),
    sections,
  };
}

// --- Alignment: find a slide's chords in the chart ---------------------------

/** A word of the chart's lyric stream, with the chords sung on it. */
interface StreamWord {
  word: string;
  /** The chart line it's on, counted from the top. */
  line: number;
  /** Chords that land on this word, each with its offset into the raw token. */
  chords: { offset: number; chord: string }[];
}

/**
 * A chord-only run between words: an intro, a turnaround, an instrumental.
 * `beforeWord` is the stream index of the next sung word (stream length if
 * it's at the very end).
 */
interface InstrumentalRun {
  beforeWord: number;
  label: string;
  lines: ChartLine[];
}

interface ChartStream {
  words: StreamWord[];
  instrumentals: InstrumentalRun[];
}

/** Tokens that are performance notes, not lyrics — dropped before matching. */
const REPEAT_MARK = /^\(?(x|×)\s?\d+\)?$|^\(?\d+x\)?$|^\(repeat\)$/i;

/**
 * Split a line's text into whitespace-delimited raw tokens with their start
 * offsets, so chords (placed by character offset) can be attached to words.
 */
function rawTokens(text: string): { start: number; end: number; raw: string }[] {
  const out: { start: number; end: number; raw: string }[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ start: m.index, end: m.index + m[0].length, raw: m[0] });
  return out;
}

function normWord(raw: string): string | null {
  if (REPEAT_MARK.test(raw)) return null;
  const t = tokenize(raw);
  return t.length > 0 ? t.join("") : null;
}

function buildStream(chart: ChordChart): ChartStream {
  const words: StreamWord[] = [];
  const instrumentals: InstrumentalRun[] = [];
  let lineNo = 0;
  for (const section of chart.sections) {
    for (const stanza of section.stanzas) {
      let run: ChartLine[] = [];
      const flushRun = () => {
        if (run.length === 0) return;
        instrumentals.push({ beforeWord: words.length, label: section.label, lines: run });
        run = [];
      };
      for (const line of stanza) {
        const toks = rawTokens(line.text)
          .map((t) => ({ ...t, word: normWord(t.raw) }))
          .filter((t): t is typeof t & { word: string } => t.word !== null);
        if (toks.length === 0) {
          if (line.chords.length > 0) run.push(line);
          continue;
        }
        flushRun();
        const onLine = lineNo++;
        const lineWords: StreamWord[] = toks.map((t) => ({ word: t.word, line: onLine, chords: [] }));
        for (const c of line.chords) {
          // The word the chord sits on: the last token starting at or before
          // it; a chord before the first word goes on the first word.
          let idx = 0;
          for (let i = 0; i < toks.length; i++) if (toks[i]!.start <= c.pos) idx = i;
          // A chord in the gap between two words is played on the next one.
          if (c.pos >= toks[idx]!.end && idx + 1 < toks.length) idx += 1;
          const tok = toks[idx]!;
          const isTrailingAfterLine = idx === toks.length - 1 && c.pos >= tok.end;
          const offset = isTrailingAfterLine
            ? Math.max(tok.raw.length, c.pos - tok.start)
            : Math.max(0, Math.min(c.pos - tok.start, tok.raw.length));
          lineWords[idx]!.chords.push({ offset, chord: c.chord });
        }
        words.push(...lineWords);
      }
      flushRun();
    }
  }
  return { words, instrumentals };
}

/** A slide line with its chords placed, ready to render. */
export interface AlignedLine {
  text: string;
  chords: PlacedChord[];
}

export interface AlignedSlide {
  lines: AlignedLine[];
  /** Chord-only lines played right after this slide (turnarounds, instrumentals). */
  after: { label: string; lines: ChartLine[] }[];
  /** False if the slide's words weren't found in the chart — show lyrics only. */
  matched: boolean;
}

/**
 * Where in the chart stream a slide's words appear: exact run first; failing
 * that, the window with the most words in common (lyrics edited slightly).
 */
function locate(stream: StreamWord[], target: string[], hint: number): number | null {
  const n = target.length;
  if (n === 0 || stream.length < n) return null;
  let best: number | null = null;
  let bestScore = 0;
  for (let i = 0; i + n <= stream.length; i++) {
    let score = 0;
    for (let j = 0; j < n; j++) if (stream[i + j]!.word === target[j]) score += 1;
    // Prefer the occurrence nearest the hint (the previous slide's end), so a
    // chorus written out twice with different chords picks the right copy.
    if (score > bestScore || (score === bestScore && best !== null && Math.abs(i - hint) < Math.abs(best - hint))) {
      bestScore = score;
      best = i;
    }
  }
  return bestScore / n >= 0.6 ? best : null;
}

/**
 * Place chords onto every slide of a song.
 *
 * `slides` is the resolved sequence as the projector plays it (leading blank
 * included, lyrics as shown). The synthetic blank slide (empty lyrics) at the
 * start of the song gets the chart's intro — whatever chord-only lines come
 * before the first sung word.
 */
export function alignSlides(chart: ChordChart, slides: { lyrics: string }[]): AlignedSlide[] {
  const stream = buildStream(chart);
  let hint = 0;
  return slides.map((slide) => {
    const lines = slide.lyrics.split("\n");
    if (slide.lyrics.trim() === "") {
      const intro = stream.instrumentals.filter((r) => r.beforeWord === 0);
      return { lines: [], after: intro.map(({ label, lines }) => ({ label, lines })), matched: intro.length > 0 };
    }
    const lineToks = lines.map((l) =>
      rawTokens(l)
        .map((t) => ({ ...t, word: normWord(t.raw) }))
        .filter((t): t is typeof t & { word: string } => t.word !== null),
    );
    const target = lineToks.flat().map((t) => t.word);
    const at = locate(stream.words, target, hint);
    if (at === null) {
      return { lines: lines.map((text) => ({ text, chords: [] })), after: [], matched: false };
    }
    hint = at + target.length;
    let k = at;
    const aligned = lines.map((text, li) => {
      const chords: PlacedChord[] = [];
      const rowToks = lineToks[li]!;
      rowToks.forEach((tok, ti) => {
        const sw = stream.words[k++];
        if (!sw || sw.word !== tok.word) return;
        const isLastOnLine = ti === rowToks.length - 1;
        for (const c of sw.chords) {
          const off = isLastOnLine && c.offset >= tok.raw.length
            ? c.offset
            : Math.min(c.offset, tok.raw.length);
          chords.push({ pos: tok.start + off, chord: c.chord });
        }
      });
      return { text, chords };
    });
    const end = at + target.length;
    const after = stream.instrumentals
      .filter((r) => r.beforeWord === end)
      .map(({ label, lines }) => ({ label, lines }));
    return { lines: aligned, after, matched: true };
  });
}

// --- The same for slides worded differently ----------------------------------

/** Words of a slide compared when finding it. */
const LOCATE_WORDS = 48;
/** A slide is found from one of its first few words, so up to three added at
 * its start still find it. */
const LOCATE_STARTS = 4;
/** A line by itself has to be this long to be found: a shorter one is in many places. */
const ALONE_WORDS = 3;

// The three below are the shared core's (`chord_edit.rs`: `locate`, `align`,
// `common_run`), so the phone and the browser put a chord on the same word.
// For showing a chart only: the editor saves what `alignSlides` gives it.

/**
 * Where in the chart stream a reworded slide's words appear: exactly as they
 * are, or else the place with the most words in common, in order, at least
 * 60% — the closest together, then the one nearest `hint`.
 */
function locateReworded(stream: StreamWord[], target: string[], hint: number): number | null {
  const probe = target.slice(0, LOCATE_WORDS);
  const n = probe.length;
  if (n === 0) return null;
  const nearest = (at: number[]) => at.reduce((a, b) => (Math.abs(b - hint) < Math.abs(a - hint) ? b : a));
  const exact = stream.flatMap((_, i) => (probe.every((w, j) => stream[i + j]?.word === w) ? [i] : []));
  if (exact.length > 0) return nearest(exact);
  const starts = new Set(probe.slice(0, LOCATE_STARTS));
  let best: { at: number; score: number; span: number } | null = null;
  for (let at = 0; at < stream.length; at++) {
    if (!starts.has(stream[at]!.word)) continue;
    const run = commonRun(probe, stream.slice(at, windowEnd(at, n)));
    const score = run.length;
    const span = run[run.length - 1]![1] - run[0]![1];
    const closer = () => Math.abs(at - hint) < Math.abs(best!.at - hint);
    if (!best || score > best.score || (score === best.score && (span < best.span || (span === best.span && closer())))) {
      best = { at, score, span };
    }
  }
  return best && best.score / n >= 0.6 ? best.at : null;
}

/** A little past the slide's length, for words taken out of the slide. */
const windowEnd = (at: number, n: number) => at + n + Math.max(2, Math.floor(n / 2));

/** The longest run of words both have in the same order, as index pairs. */
function commonRun(target: string[], window: StreamWord[]): [number, number][] {
  const n = target.length;
  const m = window.length;
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] = target[i] === window[j]!.word ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (target[i] === window[j]!.word) pairs.push([i++, j++]);
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

/**
 * Which chart word each of the slide's words is, once the slide is found at
 * `at`. Between two matches, the same number of words on each side is a word
 * that was edited. A word with no partner (null) is new.
 */
function alignWords(stream: StreamWord[], at: number, target: string[]): (number | null)[] {
  const n = target.length;
  const window = stream.slice(at, windowEnd(at, n));
  const out: (number | null)[] = target.map(() => null);
  let ti = 0;
  let sj = 0;
  let prev: number | null = null;
  for (const [pi, pj] of [...commonRun(target, window), [n, window.length] as [number, number]]) {
    const gapT = pi - ti;
    const gapS = pj - sj;
    const next = pi < n ? pj : null;
    if (gapT > 0 && (gapT === gapS || (next === null && gapS >= gapT))) {
      for (let k = 0; k < gapT; k++) {
        const beside = (m: number | null) => m !== null && window[m]!.line === window[sj + k]!.line;
        if (beside(prev) || beside(next)) out[ti + k] = at + sj + k;
      }
    }
    if (pi < n) {
      out[pi] = at + pj;
      prev = pj;
    }
    ti = pi + 1;
    sj = pj + 1;
  }
  return out;
}

/**
 * `alignSlides` for a chart that's only read (the band screens, practising),
 * where a service's slides may be worded differently from the chart: a line
 * added, words changed. Chords stay on the words they were on, and a word
 * with none in the chart has none.
 */
export function alignRewordedSlides(chart: ChordChart, slides: { lyrics: string }[]): AlignedSlide[] {
  const { words: stream, instrumentals } = buildStream(chart);
  const lineWords = new Map<number, number[]>();
  stream.forEach((w, i) => lineWords.set(w.line, [...(lineWords.get(w.line) ?? []), i]));
  let hint = 0;
  const found = slides.map((slide) => {
    const lines = slide.lyrics.split("\n");
    const toks = lines.map((l) =>
      rawTokens(l)
        .map((t) => ({ ...t, word: normWord(t.raw) }))
        .filter((t): t is typeof t & { word: string } => t.word !== null),
    );
    const target = toks.flat().map((t) => t.word);
    const at = locateReworded(stream, target, hint);
    let on: (number | null)[][];
    if (at !== null) {
      hint = at + target.length;
      const words = alignWords(stream, at, target);
      let k = 0;
      on = toks.map((row) => {
        const line = row.map(() => words[k++]!);
        // Fewer than half its words in the chart: a new line, and a word it
        // happens to share has no chord.
        return line.filter((w) => w !== null).length * 2 < line.length ? line.map(() => null) : line;
      });
    } else {
      // A line added to a short slide, or lines of two sections put together:
      // each line that's a whole line of the chart is found by itself.
      let near = 0;
      on = toks.map((row) => {
        const same = [...lineWords.values()].filter(
          (l) => row.length >= ALONE_WORDS && l.length === row.length && l.every((w, i) => stream[w]!.word === row[i]!.word),
        );
        if (same.length === 0) return row.map(() => null);
        const line = same.reduce((a, b) => (Math.abs(b[0]! - near) < Math.abs(a[0]! - near) ? b : a));
        near = line[line.length - 1]! + 1;
        return line;
      });
    }
    const words = on.flat();
    const held = words.filter((w): w is number => w !== null);
    const last = Math.max(-1, ...held);
    return { lines, toks, on, held, last, whole: at !== null, trailing: words.length - 1 - words.lastIndexOf(last) };
  });

  // Chord-only lines come after the slide that ends where they begin, or as
  // near as its rewording leaves it.
  const heldAnywhere = new Set(found.flatMap((f) => f.held));
  const endsAt = (f: (typeof found)[number], before: number): boolean => {
    if (f.last < 0 || f.last > before) return false;
    for (let w = f.last + 1; w <= before; w++) if (heldAnywhere.has(w)) return false;
    return f.last === before || stream[f.last]!.line === stream[before]!.line || before - f.last <= f.trailing + 2;
  };
  return found.map((f, i) => {
    const runs = instrumentals.filter(({ beforeWord }) => {
      if (slides[i]!.lyrics.trim() === "") return beforeWord === 0;
      if (beforeWord === 0 || !endsAt(f, beforeWord - 1)) return false;
      return f.whole || !found.some((o) => o.whole && endsAt(o, beforeWord - 1));
    });
    const after = runs.map(({ label, lines }) => ({ label, lines }));
    if (slides[i]!.lyrics.trim() === "") return { lines: [], after, matched: after.length > 0 };
    const lines = f.lines.map((text, li) => {
      const row = f.toks[li]!;
      const chords = row.flatMap((tok, ti): PlacedChord[] => {
        const w = f.on[li]![ti];
        if (w == null) return [];
        return stream[w]!.chords.map((c) => ({
          pos: tok.start + (ti === row.length - 1 && c.offset >= tok.raw.length ? c.offset : Math.min(c.offset, tok.raw.length)),
          chord: c.chord,
        }));
      });
      return { text, chords };
    });
    return { lines, after, matched: f.held.length > 0 };
  });
}

// --- Transposition -----------------------------------------------------------

export function transposeLines<T extends { chords: PlacedChord[] }>(
  lines: T[],
  semitones: number,
  targetKey: string | null,
): T[] {
  if (((semitones % 12) + 12) % 12 === 0) return lines;
  return lines.map((l) => ({
    ...l,
    chords: l.chords.map((c) => ({ ...c, chord: transposeChord(c.chord, semitones, targetKey) })),
  }));
}

/** The key a chart sounds in after `semitones` of transposition. */
export function displayKey(chart: ChordChart | null, semitones: number): string | null {
  if (!chart?.key) return null;
  return transposeKey(chart.key, semitones);
}

// --- Rendering helper --------------------------------------------------------

/**
 * Lay chords out over lyrics as two monospace rows. Chords never overlap: one
 * that would collide with the previous is pushed right and the lyric padded,
 * which is what a musician would pencil in.
 */
export function renderChordRows(line: AlignedLine | ChartLine): { chords: string; lyrics: string } {
  let chordRow = "";
  let lyricRow = line.text;
  let shift = 0;
  const sorted = [...line.chords].sort((a, b) => a.pos - b.pos);
  for (const c of sorted) {
    let col = c.pos + shift;
    if (chordRow.length > 0 && col < chordRow.length + 1) {
      const push = chordRow.length + 1 - col;
      // Pad the lyric at the chord's position so the words stay under it.
      const at = Math.min(c.pos + shift, lyricRow.length);
      lyricRow = lyricRow.slice(0, at) + " ".repeat(push) + lyricRow.slice(at);
      shift += push;
      col += push;
    }
    chordRow = chordRow.padEnd(col, " ") + c.chord;
  }
  return { chords: chordRow, lyrics: lyricRow };
}

/** The key a stored chart is written in: the key kept with it, else the
 * chart's own. */
export function writtenKeyOf(stored: { chart_json: string; original_key: string | null } | null | undefined): string | null {
  if (!stored) return null;
  return stored.original_key ?? parseStoredChart(stored.chart_json)?.key ?? null;
}

/**
 * Semitones from a chart's own key to the key the service plays it in, the
 * short way round (G → Bb is +3, G → E is -3). The band screen and practising both use it.
 */
export function serviceTranspose(chart: ChordChart | null, songKey: string | null | undefined): number {
  const up = semitonesToKey(chart?.key, songKey);
  return up > 6 ? up - 12 : up;
}

/** A stored chart, with the key kept beside it when the chart itself has
 * none: what the band reads, live and practising. */
export function storedChartWithKey(stored: { chart_json: string; original_key: string | null } | null | undefined): ChordChart | null {
  const parsed = parseStoredChart(stored?.chart_json);
  const written = writtenKeyOf(stored);
  return parsed && !parsed.key && written ? { ...parsed, key: written } : parsed;
}
