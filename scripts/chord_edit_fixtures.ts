/**
 * Shared cases for tapping a word to place or clear its chords
 * (data/fixtures/chord_edit.json). The TypeScript here is the spec; the Rust
 * core (crates/core/src/chord_edit.rs) and the column renderers must answer
 * the same. Regenerate after a deliberate change:
 *
 *   npx tsx scripts/chord_edit_fixtures.ts
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { parseChord } from "../src/lib/chords/chord";
import { renderChordRows } from "../src/lib/chords/chart";
import { lineWords } from "../src/lib/chords/lineWords";
import { parseSong, sectionLabel, tokenize, type ParsedSection } from "../src/lib/parseSong";

const ERR_READ = "This chart couldn't be read.";
const ERR_VERSION = "This chart was saved by a newer version of Church Slides, so it can't be edited here.";
const ERR_WORD = "That word isn't in this song.";
const ERR_REPEAT = "A repeat mark can't hold a chord.";

const REPEAT_MARK = /^\(?(x|×)\s?\d+\)?$|^\(?\d+x\)?$|^\(repeat\)$/i;

type Chord = { pos: number; chord: string; [k: string]: unknown };
type Line = { text?: string; chords?: Chord[]; [k: string]: unknown };
type Chart = { version?: unknown; key?: unknown; tempo?: unknown; time?: unknown; sections?: { label?: string; stanzas?: Line[][]; [k: string]: unknown }[]; [k: string]: unknown };

type BodyWord = { text: string; tokenStart: number; letterOffset: number; chords: string };
type BodyLine = { slide: number; section: string; chartLabel: string; text: string; words: BodyWord[] };
type Target = { globalLine: number; word: number; norm: string; raw: string; letterOffset: number };
type StreamWord = { norm: string; raw: string; section: number; stanza: number; line: number; tokIndex: number; symbols: string[] };
type Tok = { start: number; end: number; raw: string; norm: string };

function chartNorm(raw: string): string | null {
  if (REPEAT_MARK.test(raw)) return null;
  const parts = tokenize(raw);
  return parts.length ? parts.join("") : null;
}

function chartLabel(section: ParsedSection): string {
  const names: Record<string, string> = {
    verse: "Verse", chorus: "Chorus", bridge: "Bridge", tag: "Tag", intro: "Intro", outro: "Outro",
    "pre-chorus": "Pre-Chorus", instrumental: "Instrumental", other: "Other",
  };
  const name = names[section.type] ?? "Other";
  return section.type === "verse" || section.number > 1 ? `${name} ${section.number}` : name;
}

function bodyLines(body: string): BodyLine[] {
  const out: BodyLine[] = [];
  parseSong(body).slides.forEach((slide, si) => {
    const heading = sectionLabel(slide.section);
    const label = chartLabel(slide.section);
    slide.lyrics.split("\n").forEach((text, li) => {
      out.push({
        slide: si,
        section: slide.order_in_section === 0 && li === 0 ? heading : "",
        chartLabel: label,
        text,
        words: lineWords(text).map((w) => ({ text: w.text, tokenStart: w.tokenStart, letterOffset: w.start - w.tokenStart, chords: "" })),
      });
    });
  });
  return out;
}

function tokensOf(text: string): Tok[] {
  const out: Tok[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const norm = chartNorm(m[0]);
    if (norm) out.push({ start: m.index, end: m.index + m[0].length, raw: m[0], norm });
  }
  return out;
}

function assign(chords: Chord[], toks: Tok[]) {
  const hits: { tok: number; trailing: boolean; index: number; pos: number; chord: string }[] = [];
  if (!toks.length) return hits;
  chords.forEach((c, index) => {
    if (typeof c.pos !== "number" || c.pos < 0 || typeof c.chord !== "string") return;
    let idx = 0;
    for (let i = 0; i < toks.length; i++) if (toks[i]!.start <= c.pos) idx = i;
    if (c.pos >= toks[idx]!.end && idx + 1 < toks.length) idx += 1;
    const trailing = idx === toks.length - 1 && c.pos >= toks[idx]!.end;
    hits.push({ tok: idx, trailing, index, pos: c.pos, chord: c.chord });
  });
  return hits;
}

function symbolsOf(hits: ReturnType<typeof assign>, tok: number): string[] {
  return hits
    .filter((h) => h.tok === tok && !h.trailing)
    .sort((a, b) => a.pos - b.pos || a.index - b.index)
    .map((h) => h.chord);
}

function streamOf(root: Chart): StreamWord[] {
  const out: StreamWord[] = [];
  (root.sections ?? []).forEach((sec, si) => {
    (sec.stanzas ?? []).forEach((stanza, sti) => {
      stanza.forEach((line, li) => {
        const text = typeof line.text === "string" ? line.text : "";
        const toks = tokensOf(text);
        if (!toks.length) return;
        const hits = assign(Array.isArray(line.chords) ? line.chords : [], toks);
        toks.forEach((tok, ti) => {
          out.push({ norm: tok.norm, raw: tok.raw, section: si, stanza: sti, line: li, tokIndex: ti, symbols: symbolsOf(hits, ti) });
        });
      });
    });
  });
  return out;
}

function slideTargets(lines: BodyLine[], slide: number): Target[] {
  const out: Target[] = [];
  lines.forEach((l, gi) => {
    if (l.slide !== slide) return;
    l.words.forEach((w, wi) => {
      const norm = chartNorm(w.text);
      if (!norm) return;
      out.push({ globalLine: gi, word: wi, norm, raw: w.text, letterOffset: w.letterOffset });
    });
  });
  return out;
}

const LOCATE_WORDS = 48;
const LOCATE_STARTS = 4;

function locate(stream: StreamWord[], target: string[], hint: number): number | null {
  const probe = target.slice(0, LOCATE_WORDS);
  const n = probe.length;
  if (n === 0) return null;
  const starts = probe.slice(0, LOCATE_STARTS);
  let best: number | null = null;
  let bestScore = 0;
  for (let i = 0; i < stream.length; i++) {
    if (!starts.includes(stream[i]!.norm)) continue;
    const score = commonRun(probe, stream.slice(i, windowEnd(stream, i, n))).length;
    if (score > bestScore || (score === bestScore && best !== null && Math.abs(i - hint) < Math.abs(best - hint))) {
      bestScore = score;
      best = i;
    }
  }
  return bestScore / n >= 0.6 ? best : null;
}

const windowEnd = (stream: StreamWord[], at: number, n: number) => Math.min(stream.length, at + n + Math.max(2, Math.floor(n / 2)));

function commonRun(target: string[], window: StreamWord[]): [number, number][] {
  const n = target.length;
  const m = window.length;
  const table = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      table[i]![j] = target[i] === window[j]!.norm ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (target[i] === window[j]!.norm) pairs.push([i++, j++]);
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

function locateSlide(stream: StreamWord[], lines: BodyLine[], slide: number): number | null {
  let hint = 0;
  const slides = lines.length ? lines[lines.length - 1]!.slide + 1 : 0;
  for (let s = 0; s < slides; s++) {
    const targets = slideTargets(lines, s);
    const at = locate(stream, targets.map((t) => t.norm), hint);
    if (at !== null) {
      if (s === slide) return at;
      hint = at + targets.length;
    } else if (s === slide) return null;
  }
  return null;
}

function paint(lines: BodyLine[], stream: StreamWord[]) {
  let hint = 0;
  const slides = lines.length ? lines[lines.length - 1]!.slide + 1 : 0;
  for (let slide = 0; slide < slides; slide++) {
    const targets = slideTargets(lines, slide);
    const at = locate(stream, targets.map((t) => t.norm), hint);
    if (at === null) continue;
    hint = at + targets.length;
    const map = align(stream, at, targets.map((t) => t.norm));
    targets.forEach((t, i) => {
      const si = map[i];
      if (si != null) lines[t.globalLine]!.words[t.word]!.chords = stream[si]!.symbols.join(" ");
    });
  }
}

/** Which chart word each slide word is: the longest common run, an equal gap
 * between two matches is an edited word, and a word with no partner is new. */
function align(stream: StreamWord[], at: number, target: string[]): (number | null)[] {
  const n = target.length;
  const window = stream.slice(at, windowEnd(stream, at, n));
  const pairs = commonRun(target, window);
  const lineOf = (k: number) => `${window[k]!.section}/${window[k]!.stanza}/${window[k]!.line}`;
  const out: (number | null)[] = new Array(n).fill(null);
  let ti = 0;
  let sj = 0;
  let prev: number | null = null;
  for (const [pi, pj] of [...pairs, [n, window.length] as [number, number]]) {
    const gapT = pi - ti;
    const gapS = pj - sj;
    const next = pi < n ? pj : null;
    if (gapT > 0 && (gapT === gapS || (next === null && gapS >= gapT))) {
      for (let k = 0; k < gapT; k++) {
        const sk = sj + k;
        const beside = (m: number | null) => m !== null && lineOf(m) === lineOf(sk);
        if (beside(prev) || beside(next)) out[ti + k] = at + sk;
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

/** A word the chart doesn't have yet, put in just after (or before) its neighbour. */
function insertWord(root: Chart, beside: StreamWord, ahead: boolean, newRaw: string, letterOffset: number, symbols: string[]): boolean {
  const line = root.sections?.[beside.section]?.stanzas?.[beside.stanza]?.[beside.line];
  if (!line) return false;
  const text = typeof line.text === "string" ? line.text : "";
  const tok = tokensOf(text)[beside.tokIndex];
  if (!tok) return false;
  const at = ahead ? tok.start : tok.end;
  const insert = ahead ? `${newRaw} ` : ` ${newRaw}`;
  const wordStart = ahead ? tok.start : tok.end + 1;
  const chords = Array.isArray(line.chords) ? line.chords : [];
  for (const c of chords) {
    if (typeof c.pos !== "number") continue;
    if (ahead ? c.pos >= at : c.pos > at) c.pos += insert.length;
  }
  const pos = wordStart + letterOffset;
  const insertAt = chords.findIndex((c) => (typeof c.pos === "number" ? c.pos : 0) > pos);
  const added = symbols.map((chord) => ({ pos, chord }));
  if (insertAt < 0) chords.push(...added);
  else chords.splice(insertAt, 0, ...added);
  line.text = text.slice(0, at) + insert + text.slice(at);
  line.chords = chords;
  return true;
}

function hasChord(root: Chart): boolean {
  return (root.sections ?? []).some((s) => (s.stanzas ?? []).some((st) => st.some((l) => (l.chords ?? []).some((c) => typeof c.chord === "string" && c.chord !== ""))));
}

function worthKeeping(root: Chart): boolean {
  if (hasChord(root)) return true;
  if (typeof root.key === "string" && root.key.trim() !== "") return true;
  if (typeof root.tempo === "number" || (typeof root.time === "string" && root.time !== "")) return true;
  return Object.keys(root).some((k) => !["version", "key", "tempo", "time", "sections"].includes(k));
}

function normalizeSymbol(raw: string): string {
  const chars = [...raw.trim()].map((c) => (c === "♯" ? "#" : c === "♭" ? "b" : c));
  return chars.map((c, i) => ((i === 0 || chars[i - 1] === "/") && c >= "a" && c <= "g" ? c.toUpperCase() : c)).join("");
}

function normalizeSymbols(symbols: string): { symbols: string[] } | { error: string } {
  const trimmed = symbols.trim();
  if (!trimmed) return { symbols: [] };
  const out: string[] = [];
  for (const part of trimmed.split(/\s+/)) {
    const norm = normalizeSymbol(part);
    if (!parseChord(norm)) return { error: `"${part}" isn't a chord. Try one like G, Em7, or 4.` };
    out.push(norm);
  }
  return { symbols: out };
}

function loadChart(json: string | null): { chart: Chart | null } | { error: string } {
  if (json == null || json.trim() === "" || json.trim() === "null") return { chart: null };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { error: ERR_READ };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: ERR_READ };
  const chart = value as Chart;
  if (chart.version !== undefined) {
    if (typeof chart.version !== "number") return { error: ERR_READ };
    if (chart.version !== 1) return { error: ERR_VERSION };
  }
  if (chart.sections !== undefined && !Array.isArray(chart.sections)) return { error: ERR_READ };
  return { chart };
}

function buildSections(lines: BodyLine[], targetLine: number, targetWord: number, symbols: string[]) {
  const sections: { label: string; stanzas: { text: string; chords: { pos: number; chord: string }[] }[][] }[] = [];
  let current = -1;
  lines.forEach((l, gi) => {
    if (current !== l.slide) {
      current = l.slide;
      if (sections[sections.length - 1]?.label !== l.chartLabel) sections.push({ label: l.chartLabel, stanzas: [] });
      sections[sections.length - 1]!.stanzas.push([]);
    }
    const chords: { pos: number; chord: string }[] = [];
    if (gi === targetLine) {
      const w = l.words[targetWord];
      if (w) for (const sym of symbols) chords.push({ pos: w.tokenStart + w.letterOffset, chord: sym });
    }
    sections[sections.length - 1]!.stanzas.at(-1)!.push({ text: l.text, chords });
  });
  return sections;
}

function editLines(body: string, chartJson: string | null): { out: { section: string; words: { text: string; chords: string }[] }[] } | { error: string } {
  const loaded = loadChart(chartJson);
  if ("error" in loaded) return loaded;
  const lines = bodyLines(body);
  if (loaded.chart) paint(lines, streamOf(loaded.chart));
  return { out: lines.map((l) => ({ section: l.section, words: l.words.map((w) => ({ text: w.text, chords: w.chords })) })) };
}

function place(body: string, chartJson: string | null, line: number, word: number, rawSymbols: string): { out: string | null; exact?: boolean } | { error: string } {
  const parsed = normalizeSymbols(rawSymbols);
  if ("error" in parsed) return parsed;
  const symbols = parsed.symbols;
  const lines = bodyLines(body);
  const bodyWord = lines[line]?.words[word];
  if (!bodyWord) return { error: ERR_WORD };
  if (!chartNorm(bodyWord.text)) return { error: REPEAT_MARK.test(bodyWord.text) ? ERR_REPEAT : ERR_WORD };
  const loaded = loadChart(chartJson);
  if ("error" in loaded) return loaded;
  if (!loaded.chart) {
    if (!symbols.length) return { out: null };
    return {
      exact: true,
      out: JSON.stringify({ version: 1, key: null, tempo: null, time: null, sections: buildSections(lines, line, word, symbols) }),
    };
  }
  const root = JSON.parse(JSON.stringify(loaded.chart)) as Chart;
  const had = hasChord(root);
  const stream = streamOf(root);
  const slide = lines[line]!.slide;
  const targets = slideTargets(lines, slide);
  const local = targets.findIndex((t) => t.globalLine === line && t.word === word);
  if (local < 0) return { error: ERR_WORD };
  let changed = false;
  const at = locateSlide(stream, lines, slide);
  if (at !== null) {
    const map = align(stream, at, targets.map((t) => t.norm));
    const si = map[local];
    if (si != null) {
      changed = editWord(root, stream[si]!, targets[local]!.raw, targets[local]!.letterOffset, symbols);
    } else if (symbols.length) {
      // Beside a neighbour on the same line when it has one, so a word put in
      // at a line's start stays on that line in the chart.
      const near = (from: number, step: number, sameLine: boolean): number | null => {
        for (let i = from; i >= 0 && i < map.length; i += step) {
          if (map[i] != null && (!sameLine || targets[i]!.globalLine === line)) return map[i]!;
        }
        return null;
      };
      const before = near(local - 1, -1, true);
      const after = before == null ? near(local + 1, 1, true) : null;
      const beside = before ?? after ?? near(local - 1, -1, false) ?? near(local + 1, 1, false);
      const ahead = before == null && (after != null || near(local - 1, -1, false) == null);
      if (beside != null) changed = insertWord(root, stream[beside]!, ahead, targets[local]!.raw, targets[local]!.letterOffset, symbols);
    }
  } else if (symbols.length && stream.length === 0 && !had) {
    root.sections = buildSections(lines, line, word, symbols);
    changed = true;
  } else if (symbols.length) {
    root.sections = root.sections ?? [];
    root.sections.push(slideSection(lines, slide, line, word, symbols));
    changed = true;
  }
  if (changed && root.version === undefined) root.version = 1;
  if (!changed) return { out: worthKeeping(root) ? (chartJson ?? "").trim() : null };
  if (!worthKeeping(root)) return { out: null };
  return { out: JSON.stringify(root) };
}

function editWord(root: Chart, sw: StreamWord, newRaw: string, letterOffset: number, symbols: string[]): boolean {
  const line = root.sections?.[sw.section]?.stanzas?.[sw.stanza]?.[sw.line];
  if (!line) return false;
  const text = typeof line.text === "string" ? line.text : "";
  const chords = Array.isArray(line.chords) ? line.chords : [];
  const toks = tokensOf(text);
  const tok = toks[sw.tokIndex];
  if (!tok) return false;
  const hits = assign(chords, toks);
  const existing = symbolsOf(hits, sw.tokIndex);
  const same = existing.join("\u0000") === symbols.join("\u0000");
  if (tok.raw === newRaw && same) return false;
  const remove = new Set(same ? [] : hits.filter((h) => h.tok === sw.tokIndex && !h.trailing).map((h) => h.index));
  // String length is UTF-16 code units, the same count the chart stores.
  const utf16Delta = newRaw.length - (tok.end - tok.start);
  if (tok.raw !== newRaw && utf16Delta !== 0) {
    chords.forEach((c, i) => {
      if (remove.has(i) || typeof c.pos !== "number" || c.pos < tok.end) return;
      c.pos += utf16Delta;
    });
  }
  const kept = chords.filter((_, i) => !remove.has(i));
  if (!same) {
    const pos = tok.start + letterOffset;
    const insertAt = kept.findIndex((c) => typeof c.pos === "number" && c.pos > pos);
    const added = symbols.map((chord) => ({ pos, chord }));
    if (insertAt < 0) kept.push(...added);
    else kept.splice(insertAt, 0, ...added);
  }
  if (tok.raw !== newRaw) line.text = text.slice(0, tok.start) + newRaw + text.slice(tok.end);
  line.chords = kept;
  return true;
}

function slideSection(lines: BodyLine[], slide: number, targetLine: number, targetWord: number, symbols: string[]) {
  const label = lines.find((l) => l.slide === slide)?.chartLabel ?? "";
  const stanza: { text: string; chords: { pos: number; chord: string }[] }[] = [];
  lines.forEach((l, gi) => {
    if (l.slide !== slide) return;
    const chords: { pos: number; chord: string }[] = [];
    if (gi === targetLine) {
      const w = l.words[targetWord];
      if (w) for (const sym of symbols) chords.push({ pos: w.tokenStart + w.letterOffset, chord: sym });
    }
    stanza.push({ text: l.text, chords });
  });
  return { label, stanzas: [stanza] };
}

function segments(line: { text: string; chords: { pos: number; chord: string }[] }) {
  const text = line.text;
  const sorted = [...line.chords].sort((a, b) => a.pos - b.pos);
  const out: { chord: string | null; text: string }[] = [];
  const first = sorted.length ? Math.min(sorted[0]!.pos, text.length) : text.length;
  if (first > 0 || sorted.length === 0) out.push({ chord: null, text: text.slice(0, first) });
  sorted.forEach((c, i) => {
    const start = Math.min(c.pos, text.length);
    const next = sorted[i + 1];
    const end = Math.max(start, next ? Math.min(next.pos, text.length) : text.length);
    out.push({ chord: c.chord, text: text.slice(start, end) });
  });
  return out;
}

const VERSE = "[Verse 1]\nAmazing grace how sweet\n\nStill the verse\n\n[Chorus]\nHoly, holy, holy";
const SIMPLE = "[Verse 1]\nAmazing grace";
const ONE = "[Verse 1]\nAmazing grace how sweet";

function lineCase(name: string, body: string, chart: string | null) {
  const got = editLines(body, chart);
  return "error" in got ? { name, body, chart, error: got.error } : { name, body, chart, out: got.out };
}

function placeCase(name: string, body: string, chart: string | null, line: number, word: number, symbols: string) {
  const got = place(body, chart, line, word, symbols);
  return "error" in got
    ? { name, body, chart, line, word, symbols, error: got.error }
    : { name, body, chart, line, word, symbols, out: got.out, ...(got.exact ? { exact: true } : {}) };
}

export function chordEditFixtures() {
  const withChord = JSON.stringify({
    version: 1,
    key: "D",
    tempo: 72,
    time: "6/8",
    source: "onsong",
    publisher: "hymnal",
    sections: [
      {
        label: "Intro",
        note: "soft",
        stanzas: [[{ text: "", chords: [{ pos: 0, chord: "G" }, { pos: 4, chord: "D" }], extra: true }]],
      },
      {
        label: "Verse 1",
        stanzas: [[
          {
            text: "Amazing grace how sweet",
            chords: [
              { pos: 0, chord: "G" },
              { pos: 3, chord: "D/F#", hold: "z" },
              { pos: 8, chord: "C" },
              { pos: 40, chord: "Em" },
            ],
          },
        ]],
      },
    ],
  });
  const twoLines = JSON.stringify({
    version: 1,
    key: "G",
    sections: [{
      label: "Verse 1",
      stanzas: [[
        { text: "Amazing grace", chords: [{ pos: 0, chord: "G" }] },
        { text: "how sweet", chords: [{ pos: 0, chord: "C" }] },
      ]],
    }],
  });
  const repeated = JSON.stringify({
    version: 1,
    key: "G",
    sections: [
      { label: "Chorus", stanzas: [[{ text: "Holy holy", chords: [{ pos: 0, chord: "G" }] }]] },
      { label: "Verse 1", stanzas: [[{ text: "Other words live here", chords: [{ pos: 0, chord: "D" }] }]] },
      { label: "Chorus", stanzas: [[{ text: "Holy holy", chords: [{ pos: 0, chord: "C" }] }]] },
    ],
  });
  const edited = JSON.stringify({
    version: 1,
    key: "G",
    sections: [{ label: "Verse", stanzas: [[{ text: "Amazing grace how sweet the sound", chords: [{ pos: 8, chord: "C" }] }]] }],
  });
  const night = JSON.stringify({
    version: 1,
    key: "G",
    sections: [{ label: "Verse 1", stanzas: [[{ text: "O holy night the stars are brightly shining", chords: [{ pos: 0, chord: "G" }, { pos: 7, chord: "C" }, { pos: 27, chord: "D" }] }]] }],
  });
  const first = place(SIMPLE, null, 0, 0, "G");
  if ("error" in first || !first.out) throw new Error("first chord");
  const withBoth = place(SIMPLE, first.out, 0, 1, "C");
  if ("error" in withBoth || !withBoth.out) throw new Error("second chord");
  const lines = [
    lineCase("sections and repeated words, no chart yet", VERSE, null),
    lineCase("chords on words, trailing and instrumental stay off the words", ONE, withChord),
    lineCase("an edited word still shows the chord", "[Verse 1]\nAmazing mercy how sweet the sound", edited),
    lineCase("a word taken out doesn't move the chords after it", "[Verse 1]\nO holy night stars are brightly shining", night),
    lineCase("a word put in doesn't move the chords after it", "[Verse 1]\nO holy night the stars are so brightly shining", night),
    lineCase("a chart that breaks the line differently", ONE, twoLines),
    lineCase("each copy of a chorus keeps its own chords", "[Chorus]\nHoly holy\n\n[Verse 1]\nOther words live here\n\n[Chorus]\nHoly holy", repeated),
    lineCase("a newer chart is refused", SIMPLE, JSON.stringify({ version: 2, key: "G", sections: [] })),
    lineCase("a chart that isn't JSON is refused", SIMPLE, "{"),
  ];
  const placeCases = [
    placeCase("first chord leaves the key unset", SIMPLE, null, 0, 0, "G"),
    placeCase("several chords and a slash chord", "[Verse 1]\nAlleluia", null, 0, 0, "A A2sus"),
    placeCase("a slash chord on the next word", "[Verse 1]\nAlleluia praise", null, 0, 1, "D/F#"),
    placeCase("a second chord on the line", SIMPLE, first.out, 0, 1, "C"),
    placeCase("replacing the chord on a word", SIMPLE, first.out, 0, 0, "D"),
    placeCase("clearing one word leaves the other", SIMPLE, withBoth.out, 0, 0, ""),
    placeCase("clearing the last chord keeps the key, tempo and time", SIMPLE, JSON.stringify({ version: 1, key: "D", tempo: 90, time: "3/4", sections: [{ label: "Verse 1", stanzas: [[{ text: "Amazing grace", chords: [{ pos: 0, chord: "G" }] }]] }] }), 0, 0, ""),
    placeCase("clearing when there is no chart", SIMPLE, null, 0, 0, ""),
    placeCase("a tap leaves the intro, the syllable, the trailing chord and unknown fields", ONE, withChord, 0, 3, "A"),
    placeCase("a newer chart is not rewritten", SIMPLE, JSON.stringify({ version: 2, sections: [] }), 0, 0, "G"),
    placeCase("what was typed isn't a chord", SIMPLE, null, 0, 0, "Hello"),
    placeCase("a half-typed slash chord isn't a chord", SIMPLE, null, 0, 0, "G/"),
    placeCase("one bad chord in a pair", SIMPLE, null, 0, 0, "G Hello"),
    placeCase("lowercase and a slash bass are stored as written chords", SIMPLE, null, 0, 1, "em7 d/f#"),
    placeCase("the middle holy, not the first", "[Chorus]\nHoly holy holy", null, 0, 1, "G"),
    placeCase("an edited word is updated in the chart", "[Verse 1]\nAmazing mercy how sweet the sound", edited, 0, 1, "D"),
    placeCase("a chord lands on the chart's own line", ONE, twoLines, 0, 3, "D"),
    placeCase("after a word was taken out, a chord goes on the word tapped", "[Verse 1]\nO holy night stars are brightly shining", night, 0, 1, "D"),
    placeCase("a word put in since gets its own place in the chart", "[Verse 1]\nO holy night the stars are so brightly shining", night, 0, 6, "Em"),
    placeCase("a word put in at the start goes before the first", "[Verse 1]\nSee O holy night the stars are brightly shining", night, 0, 0, "A"),
    placeCase(
      "a word put in at a line's start stays on that line",
      "[Verse 1]\nO holy night the stars\nnow are brightly shining",
      JSON.stringify({
        version: 1,
        key: "G",
        sections: [{ label: "Verse 1", stanzas: [[{ text: "O holy night the stars", chords: [{ pos: 0, chord: "G" }] }, { text: "are brightly shining", chords: [{ pos: 4, chord: "D" }] }]] }],
      }),
      1,
      0,
      "Em",
    ),
    placeCase("the column counts UTF-16, so the emoji takes two", "[Verse 1]\n\u{1F3B5} God is here", null, 0, 0, "G"),
    placeCase("an empty chart keeps its tempo and leaves the key unset", SIMPLE, JSON.stringify({ version: 1, tempo: 90, time: "3/4", sections: [] }), 0, 0, "G"),
    placeCase("a chart that already has chords keeps a missing key", SIMPLE, JSON.stringify({ version: 1, sections: [{ label: "Verse 1", stanzas: [[{ text: "Amazing grace", chords: [{ pos: 0, chord: "C" }] }]] }] }), 0, 1, "G"),
    placeCase("a repeat mark can't hold a chord", "[Verse 1]\nAmazing (x2)", null, 0, 1, "G"),
    placeCase("that word isn't there", SIMPLE, null, 4, 0, "G"),
    placeCase("clearing the last chord still keeps a source with no key", SIMPLE, JSON.stringify({ version: 1, source: "onsong", sections: [{ label: "Verse 1", stanzas: [[{ text: "Amazing grace", chords: [{ pos: 0, chord: "G" }] }]] }] }), 0, 0, ""),
  ];
  const rowLine = (name: string, text: string, chords: { pos: number; chord: string }[]) => {
    const line = { text, chords };
    return { name, line, rows: renderChordRows(line), segments: segments(line) };
  };
  const rows = [
    rowLine("plain words", "Amazing grace", [{ pos: 0, chord: "G" }, { pos: 8, chord: "C" }]),
    rowLine("emoji is two columns", "\u{1F3B5}Hi", [{ pos: 2, chord: "G" }]),
  ];
  const fixtures = { lines, place: placeCases, rows };
  check(fixtures);
  return fixtures;
}

function check(fixtures: { place: { name: string; out?: string | null; error?: string }[]; rows: { rows: { chords: string }; segments: { text: string }[] }[] }) {
  const place = (name: string) => fixtures.place.find((c) => c.name === name)!;
  const created = JSON.parse(place("first chord leaves the key unset").out as string);
  if (created.key !== null || created.version !== 1 || created.sections[0].stanzas[0][0].chords[0].chord !== "G") {
    throw new Error("a new chart should keep its key unset");
  }
  const kept = JSON.parse(place("clearing the last chord keeps the key, tempo and time").out as string);
  if (kept.key !== "D" || kept.tempo !== 90 || kept.time !== "3/4") throw new Error("metadata dropped");
  if (hasChord(kept)) throw new Error("chord remained");
  const preserved = JSON.parse(place("a tap leaves the intro, the syllable, the trailing chord and unknown fields").out as string);
  if (preserved.source !== "onsong" || preserved.publisher !== "hymnal") throw new Error("source dropped");
  if (preserved.sections[0].note !== "soft" || preserved.sections[0].stanzas[0][0].extra !== true) throw new Error("intro dropped");
  const chords = preserved.sections[1].stanzas[0][0].chords;
  if (!chords.some((c: Chord) => c.pos === 3 && c.chord === "D/F#" && c.hold === "z")) throw new Error("syllable moved");
  if (!chords.some((c: Chord) => c.pos === 40 && c.chord === "Em")) throw new Error("trailing chord dropped");
  if (place("a newer chart is not rewritten").error !== ERR_VERSION) throw new Error("version");
  const emoji = JSON.parse(place("the column counts UTF-16, so the emoji takes two").out as string);
  if (emoji.sections[0].stanzas[0][0].chords[0].pos !== 3) throw new Error(`emoji column ${emoji.sections[0].stanzas[0][0].chords[0].pos}`);
  const rows = fixtures.rows[1]!;
  if (rows.rows.chords !== "  G" || rows.segments[1]!.text !== "Hi") throw new Error("renderer columns");
}

if (process.argv[1]?.endsWith("chord_edit_fixtures.ts")) {
  const fixtures = chordEditFixtures();
  const out = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "data", "fixtures", "chord_edit.json");
  writeFileSync(out, JSON.stringify(fixtures, null, 1) + "\n");
  console.log(`wrote ${out}`);
}
