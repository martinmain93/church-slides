/**
 * Turn pasted lyrics into the song format (docs/SONG_FORMAT.md).
 *
 * A volunteer copies words from a hymn page or a note and pastes them into a
 * new song. The paste rarely has `[Verse 1]` tags or blank lines in the
 * places a slide should break, so this makes those choices:
 *
 * - A slide is two lines. Three short lines can stay together; four is split.
 *   A line much longer than the screen is broken at a sentence, then a comma.
 * - A block of lines that comes back again is one section, written once. The
 *   play order carries the repeats, the same way an imported chart does.
 * - The block that repeats most is the chorus. The same words just before it
 *   each time are a pre-chorus; a short one just after it is a tag.
 * - What is left, when the lines are the same length and the same metre, is
 *   the verses. A block that appears once and does not fit that metre is a
 *   bridge. A repeated last couplet of every verse is a chorus (a refrain);
 *   a single repeated last line stays in the verse.
 * - Labels the paste already has (`Verse 1`, `Chorus:`, `[Bridge]`) are kept.
 *   A chart (chord lines, or `[G]` in the words) is left untouched for the
 *   chord reader. So is a song that is already broken into short slides.
 */

import type { ParsedSection, SectionType } from "@/lib/parseSong";
import { parseSong } from "@/lib/parseSong";

export interface ArrangedLyrics {
  /** Song body. The original text when nothing should change. */
  body: string;
  /** Play order, or "" when the body is already in the order it is sung. */
  slideOrder: string;
  /** False when `body` is the text that was pasted. */
  changed: boolean;
}

const LINE_LIMIT = 72;
const SLIDE_LIMIT = 140;
/** A pasted song, not a line or two added to a slide. */
const SONG_LINES = 4;

const ABBREV: Record<SectionType, string> = {
  verse: "V",
  chorus: "C",
  bridge: "B",
  "pre-chorus": "P",
  tag: "T",
  intro: "I",
  outro: "O",
  instrumental: "Inst",
  other: "Other",
};

const NAMES: Record<SectionType, string> = {
  verse: "Verse",
  chorus: "Chorus",
  bridge: "Bridge",
  "pre-chorus": "Pre-Chorus",
  tag: "Tag",
  intro: "Intro",
  outro: "Outro",
  instrumental: "Instrumental",
  other: "Other",
};

/** Header words, with spaces and hyphens removed. */
const HEADER_WORDS: Record<string, SectionType> = {
  verse: "verse",
  v: "verse",
  chorus: "chorus",
  c: "chorus",
  refrain: "chorus",
  hook: "chorus",
  bridge: "bridge",
  b: "bridge",
  prechorus: "pre-chorus",
  pc: "pre-chorus",
  tag: "tag",
  t: "tag",
  intro: "intro",
  outro: "outro",
  ending: "outro",
  coda: "outro",
  instrumental: "instrumental",
};

const FOOTER = /^(?:©|\(c\)|ccli\b|songselect\b|all rights reserved|used (?:by|with) permission)\b/i;

/** A chord token, shared in spirit with the chart reader and simple enough to port. */
const CHORD_TOKEN =
  /^(?:[A-G](?:#|b)?(?:maj|min|m|dim|aug|sus|add)?\d*(?:sus\d)?(?:add\d+)?(?:\([^)]+\))?(?:\/[A-G](?:#|b)?)?|[1-7](?:b|#)?(?:m|maj|min|sus|dim|aug)?\d*|N\.?C\.?)$/i;

interface Header {
  type: SectionType;
  /** Written on the label ("Verse 2"); null when the label has no number. */
  number: number | null;
  times: number;
}

interface Stanza {
  lines: string[];
  key: string;
  /** Came from a blank-line gap, rather than one line of a block we split. */
  block: boolean;
}

interface Draft {
  role: SectionType;
  key: string;
  slides: string[];
  explicit: number | null;
}

interface Piece {
  type: SectionType;
  number: number;
  slides: string[];
}

const UNCHANGED = (body: string): ArrangedLyrics => ({ body, slideOrder: "", changed: false });

/** Enough lines (or labeled sections) that this paste is a song being set up. */
export function isSongPaste(text: string): boolean {
  const lines = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length >= SONG_LINES) return true;
  let headers = 0;
  let numbers = 0;
  for (const line of lines) {
    if (parseLyricHeader(line)) headers++;
    else if (verseNumber(line) !== null) numbers++;
  }
  if (numbers >= 2) headers += numbers;
  return headers >= 2 && lines.length >= headers + 2;
}

export function arrangeLyrics(raw: string): ArrangedLyrics {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\u00a0/g, " ");
  if (!text.trim()) return UNCHANGED(raw);
  if (isChordChart(text) || alreadyArranged(text)) return UNCHANGED(raw);

  const lines = prepareLines(text);
  if (lines.filter((l) => l.trim()).length === 0) return UNCHANGED(raw);

  const drafted = headerCount(lines) >= 2 ? fromHeaders(lines) : fromShape(lines);
  if (!drafted || drafted.length === 0) return UNCHANGED(raw);

  const { pieces, seq } = numberSections(drafted);
  if (pieces.length === 0 || pieces.every((p) => p.slides.length === 0)) return UNCHANGED(raw);

  const body = pieces.map((p) => `[${tagText(p, pieces)}]\n${p.slides.join("\n\n")}`).join("\n\n");
  if (body.trim() === text.trim()) return UNCHANGED(raw);
  return { body, slideOrder: playOrder(seq), changed: true };
}

// --- What not to touch -------------------------------------------------------

function isChordishLine(line: string): boolean {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  if (!tokens.every((t) => CHORD_TOKEN.test(t.replace(/^\(+|\)+$/g, "")))) return false;
  return tokens.some((t) => /^[A-G1-7]/i.test(t));
}

function hasInlineChord(line: string): boolean {
  const re = /\[([^\]\n]{1,16})\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (CHORD_TOKEN.test(m[1]!.trim())) return true;
  }
  return false;
}

/** Chord lines or ChordPro brackets: the chart reader already understands it. */
function isChordChart(text: string): boolean {
  let chords = 0;
  for (const line of text.split("\n")) {
    if (hasInlineChord(line)) return true;
    if (isChordishLine(line)) chords++;
  }
  return chords >= 2;
}

/** Tagged already, and no slide is too long to read. Leave the author's breaks. */
function alreadyArranged(text: string): boolean {
  if (!/^\s*\[[^\]]+\]\s*$/m.test(text)) return false;
  const { slides } = parseSong(text);
  if (slides.length === 0) return false;
  return slides.every((s) => {
    const lines = s.lyrics.split("\n").filter((l) => l.trim());
    return lines.length > 0 && lines.length <= 3 && lines.join(" ").length <= SLIDE_LIMIT && lines.every((l) => l.length <= LINE_LIMIT);
  });
}

function prepareLines(text: string): string[] {
  let lines = text.split("\n").map((l) => l.trim());
  lines = lines.filter((l) => !/^[-–—_*=.]{3,}$/.test(l));
  while (lines.length > 0 && !lines[0]!.trim()) lines.shift();
  while (lines.length > 0 && !lines[lines.length - 1]!.trim()) lines.pop();
  while (lines.length > 0 && FOOTER.test(lines[lines.length - 1]!.trim())) {
    lines.pop();
    while (lines.length > 0 && !lines[lines.length - 1]!.trim()) lines.pop();
  }
  if (lines.length > 0 && /^(lyrics|words)$/i.test(lines[0]!.trim())) lines.shift();
  while (lines.length > 0 && !lines[0]!.trim()) lines.shift();
  return lines;
}

// --- Labels ------------------------------------------------------------------

function verseNumber(line: string): number | null {
  const m = /^(\d{1,2})[.)]?$/.exec(line.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 10);
  return n >= 1 && n <= 40 ? n : null;
}

/**
 * A line that is only a section name: "Verse 1", "Chorus:", "[Bridge]",
 * "Pre-Chorus", "C1". A short abbreviation needs a number or brackets, so a
 * line that is just "C" stays a lyric (and a chord, for the chart check).
 */
function parseLyricHeader(line: string): Header | null {
  let t = line.trim();
  const wrapped = /^\[(.+)]$/.exec(t) ?? /^\((.+)\)$/.exec(t);
  if (wrapped) t = wrapped[1]!.trim();
  if (t.endsWith(":")) t = t.slice(0, -1).trim();
  let times = 1;
  const rep = /^(.*?)(?:\s+\(?\s*(?:x|×)\s*(\d+)\s*\)?)$/i.exec(t);
  if (rep?.[2]) {
    t = rep[1]!.trim();
    times = parseInt(rep[2], 10);
  }
  const m = /^([A-Za-z][A-Za-z -]{0,24}?)(?:\s*(\d+))?$/.exec(t);
  if (!m) return null;
  const word = m[1]!.toLowerCase().replace(/[\s-]+/g, "");
  const type = HEADER_WORDS[word];
  if (!type) return null;
  const abbreviated = m[1]!.trim().length <= 2;
  const numbered = m[2] !== undefined;
  if (abbreviated && !numbered && !wrapped && !line.includes(":")) return null;
  const number = numbered ? parseInt(m[2]!, 10) : null;
  if (!Number.isFinite(times) || times < 2 || times > 8) times = 1;
  return { type, number, times };
}

function headerCount(lines: string[]): number {
  let n = 0;
  let numbers = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    if (parseLyricHeader(line)) n++;
    else if (verseNumber(line) !== null) numbers++;
  }
  if (numbers >= 2) n += numbers;
  return n;
}

function fromHeaders(lines: string[]): Draft[] {
  const numbered = lines.filter((l) => verseNumber(l) !== null).length >= 2;
  const drafts: Draft[] = [];
  let type: SectionType = "verse";
  let explicit: number | null = null;
  let times = 1;
  let started = false;
  let group: string[] = [];
  let groups: string[][] = [];

  const flushGroup = () => {
    if (group.length > 0) groups.push(group);
    group = [];
  };
  const flushChunk = () => {
    flushGroup();
    if (!started) return;
    const slides = groups.flatMap((g) => packLines(g).map((slide) => slide.join("\n"))).filter(Boolean);
    groups = [];
    if (slides.length === 0) return;
    const key = normKey(slides.join("\n").split("\n"));
    const role: SectionType = type === "instrumental" ? "tag" : type;
    const repeat = Math.max(1, times);
    for (let i = 0; i < repeat; i++) drafts.push({ role, key, slides, explicit });
  };

  for (const line of lines) {
    if (!line.trim()) {
      flushGroup();
      continue;
    }
    const header = parseLyricHeader(line);
    const num = !header && numbered ? verseNumber(line) : null;
    if (header || num !== null) {
      flushChunk();
      type = header ? header.type : "verse";
      explicit = header ? header.number : num;
      times = header ? header.times : 1;
      started = true;
      continue;
    }
    if (!started) {
      type = "verse";
      explicit = null;
      times = 1;
      started = true;
    }
    for (const part of expandSlashes(line)) group.push(...breakLongLine(part));
  }
  flushChunk();
  return drafts;
}

// --- Shape: repeats, then metre ----------------------------------------------

function fromShape(lines: string[]): Draft[] {
  // A single leading "[Verse 1]" is a label, not a line to sing. Two or more
  // labels take the header path instead, so they never reach here.
  let stanzas = blocks(lines.filter((l) => !parseLyricHeader(l)));
  if (stanzas.length === 1 && stanzas[0]!.lines.length >= 8) {
    stanzas = stanzas[0]!.lines.map((l) => makeStanza([l], false));
  }
  if (stanzas.length === 0) return [];

  const found = findChorus(stanzas);
  const chorus = found ? trimChorus(stanzas, found) : null;
  if (!chorus) {
    const refrain = peelRefrain(stanzas);
    if (refrain) {
      const chorusSlides = packLines(refrain.lines).map((s) => s.join("\n"));
      const chorusKey = normKey(refrain.lines);
      const drafts: Draft[] = [];
      for (const verse of refrain.verses) {
        drafts.push(verseDraft([verse]));
        drafts.push({ role: "chorus", key: chorusKey, slides: chorusSlides, explicit: null });
      }
      return drafts;
    }
    const drafts = verseSections(stanzas);
    relabelBridges(drafts, false);
    return drafts;
  }

  const chorusAt = new Set<number>();
  for (const hit of chorus.hits) for (let k = 0; k < chorus.length; k++) chorusAt.add(hit + k);
  const pre = new Set<number>([...chorus.pre, ...peelBeside(stanzas, chorus, -1)]);
  const tag = new Set<number>([...chorus.tag, ...peelBeside(stanzas, chorus, 1)]);
  const marked = new Set<number>([...chorusAt, ...pre, ...tag]);

  const drafts: Draft[] = [];
  let open: Stanza[] = [];
  const flushOpen = () => {
    if (open.length === 0) return;
    drafts.push(...verseSections(open));
    open = [];
  };

  for (let i = 0; i < stanzas.length; i++) {
    if (chorus.hits.includes(i)) {
      flushOpen();
      const span = stanzas.slice(i, i + chorus.length);
      drafts.push({
        role: "chorus",
        key: span.map((s) => s.key).join("\n"),
        slides: slidesOf(span),
        explicit: null,
      });
      continue;
    }
    if (chorusAt.has(i)) continue;
    if (pre.has(i)) {
      flushOpen();
      drafts.push({ role: "pre-chorus", key: stanzas[i]!.key, slides: slidesOf([stanzas[i]!]), explicit: null });
      continue;
    }
    if (tag.has(i)) {
      flushOpen();
      drafts.push({ role: "tag", key: stanzas[i]!.key, slides: slidesOf([stanzas[i]!]), explicit: null });
      continue;
    }
    if (!marked.has(i)) open.push(stanzas[i]!);
  }
  flushOpen();
  relabelBridges(drafts, true);
  return drafts;
}

/**
 * The repeated run of stanzas that most looks like a chorus: longer and more
 * regular wins. A pattern that tiles the whole song is a repeated verse, not
 * a chorus — there is nothing else for it to answer.
 */
function findChorus(stanzas: Stanza[]): { length: number; hits: number[] } | null {
  const n = stanzas.length;
  if (n < 2) return null;
  let best: { length: number; hits: number[]; score: number; lines: number } | null = null;
  const maxLen = Math.min(8, Math.floor(n / 2));
  for (let len = 1; len <= maxLen; len++) {
    const seen = new Set<string>();
    for (let i = 0; i + len <= n; i++) {
      const key = stanzas.slice(i, i + len).map((s) => s.key).join("\u0000");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const totalLines = stanzas.slice(i, i + len).reduce((a, s) => a + s.lines.length, 0);
      if (totalLines < 2) continue;
      const hits: number[] = [];
      let j = 0;
      while (j + len <= n) {
        const other = stanzas.slice(j, j + len).map((s) => s.key).join("\u0000");
        if (other === key) {
          hits.push(j);
          j += len;
        } else j++;
      }
      if (hits.length < 2) continue;
      if (hits.length * len === n) continue;
      let score = totalLines * hits.length;
      const gaps: number[] = [];
      if (hits[0]! > 0) gaps.push(hits[0]!);
      for (let h = 1; h < hits.length; h++) gaps.push(hits[h]! - (hits[h - 1]! + len));
      if (hits[hits.length - 1]! + len < n) gaps.push(n - (hits[hits.length - 1]! + len));
      const filled = gaps.filter((g) => g > 0);
      if (filled.length >= 2 && Math.max(...filled) - Math.min(...filled) <= 1) score += totalLines;
      if (!best || score > best.score || (score === best.score && totalLines > best.lines)) {
        best = { length: len, hits, score, lines: totalLines };
      }
    }
  }
  return best ? { length: best.length, hits: best.hits } : null;
}

/**
 * A short stanza glued to the front or back of every chorus — a blank line
 * before "Lift your voice", then the chorus — is that section, not part of
 * the chorus. The repeated run is what scored highest, so the short edge is
 * still attached; this hands it back.
 */
function trimChorus(
  stanzas: Stanza[],
  chorus: { length: number; hits: number[] },
): { length: number; hits: number[]; pre: Set<number>; tag: Set<number> } {
  let { length, hits } = chorus;
  const pre = new Set<number>();
  const tag = new Set<number>();
  if (length >= 2) {
    const head = stanzas[hits[0]!]!;
    const rest = stanzas.slice(hits[0]! + 1, hits[0]! + length).reduce((a, s) => a + s.lines.length, 0);
    const headSame = hits.every((h) => stanzas[h]!.key === head.key);
    // Only a blank-separated stanza. A chorus with no blank lines is one
    // section; peeling its first line would invent a pre-chorus.
    if (head.block && headSame && head.lines.length <= 2 && head.lines.length < rest) {
      for (const h of hits) pre.add(h);
      hits = hits.map((h) => h + 1);
      length -= 1;
    }
  }
  if (length >= 2) {
    const tail = stanzas[hits[0]! + length - 1]!;
    const rest = stanzas.slice(hits[0]!, hits[0]! + length - 1).reduce((a, s) => a + s.lines.length, 0);
    const tailSame = hits.every((h) => stanzas[h + length - 1]!.key === tail.key);
    if (tail.block && tailSame && tail.lines.length <= 2 && tail.lines.length < rest) {
      for (const h of hits) tag.add(h + length - 1);
      length -= 1;
    }
  }
  return { length, hits, pre, tag };
}

/**
 * The stanza touching every chorus, when it is the same words each time.
 * Before: only when a verse still remains in front of it (otherwise that
 * stanza is the verse). After: a short repeated tag, not the next verse.
 */
function peelBeside(stanzas: Stanza[], chorus: { length: number; hits: number[] }, dir: -1 | 1): Set<number> {
  const { hits, length } = chorus;
  if (hits.length < 2) return new Set();
  const idxs = hits.map((h) => (dir === -1 ? h - 1 : h + length));
  if (idxs.some((i) => i < 0 || i >= stanzas.length)) return new Set();
  const first = stanzas[idxs[0]!]!;
  if (!idxs.every((i) => stanzas[i]!.key === first.key)) return new Set();

  if (dir === -1) {
    let richer = false;
    for (let i = 0; i < hits.length; i++) {
      const gapStart = i === 0 ? 0 : hits[i - 1]! + length;
      const gap = hits[i]! - gapStart;
      if (gap < 1) return new Set();
      if (gap >= 2) richer = true;
    }
    return richer ? new Set(idxs) : new Set();
  }

  if (first.lines.length > 2) return new Set();
  let roomAfter = first.lines.length === 1;
  for (let i = 0; i < hits.length; i++) {
    const gapEnd = i + 1 < hits.length ? hits[i + 1]! : stanzas.length;
    if (gapEnd - (hits[i]! + length) >= 2) roomAfter = true;
  }
  return roomAfter ? new Set(idxs) : new Set();
}

/** The shared ending of every stanza, when it is two or more whole lines. */
function peelRefrain(stanzas: Stanza[]): { lines: string[]; verses: Stanza[] } | null {
  if (stanzas.length < 2) return null;
  const len = stanzas[0]!.lines.length;
  if (len < 4 || !stanzas.every((s) => s.lines.length === len)) return null;
  const keys = stanzas.map((s) => s.lines.map(normLine));
  let k = 0;
  while (k < len - 2) {
    const line = keys[0]![len - 1 - k];
    if (!line || !keys.every((v) => v[len - 1 - k] === line)) break;
    k++;
  }
  if (k < 2) return null;
  const lines = stanzas[0]!.lines.slice(len - k);
  const verses = stanzas.map((s) => makeStanza(s.lines.slice(0, len - k), true));
  if (verses.some((v) => v.lines.length === 0)) return null;
  return { lines, verses };
}

/**
 * Stanzas of three or more lines are each their own verse. A run of short
 * ones is a single verse's slides — unless there are eight or more lines and
 * they keep a hymn metre, in which case that metre is the verse length.
 */
function verseSections(stanzas: Stanza[]): Draft[] {
  const lines = stanzas.flatMap((s) => s.lines);
  const short = stanzas.length > 1 && stanzas.every((s) => s.lines.length <= 2);
  const exploded = stanzas.length > 1 && stanzas.every((s) => !s.block);
  if ((short || exploded) && lines.length >= 8) {
    const period = stanzaPeriod(lines.map(syllables));
    if (period) {
      const drafts: Draft[] = [];
      for (let i = 0; i < lines.length; i += period) {
        const chunk = lines.slice(i, i + period);
        drafts.push({
          role: "verse",
          key: normKey(chunk),
          slides: packLines(chunk).map((s) => s.join("\n")),
          explicit: null,
        });
      }
      return drafts;
    }
  }

  const out: Draft[] = [];
  let run: Stanza[] = [];
  const flush = () => {
    if (run.length === 0) return;
    out.push(verseDraft(run));
    run = [];
  };
  for (const s of stanzas) {
    if (s.block && s.lines.length >= 3) {
      flush();
      out.push(verseDraft([s]));
    } else run.push(s);
  }
  flush();
  return out;
}

function verseDraft(stanzas: Stanza[]): Draft {
  const lines = stanzas.flatMap((s) => s.lines);
  return { role: "verse", key: normKey(lines), slides: slidesOf(stanzas), explicit: null };
}

/**
 * A one-off section that does not share the verses' metre is a bridge (or a
 * one-line tag). The first section stays a verse: an opening of a different
 * length is still verse 1.
 */
function relabelBridges(items: Draft[], hasChorus: boolean): void {
  const verses = items.filter((i) => i.role === "verse");
  if (verses.length === 0) return;
  const profiles = verses.map(profileOf);
  let bestI = 0;
  let bestN = 0;
  for (let i = 0; i < profiles.length; i++) {
    const n = profiles.filter((p) => sameShape(p, profiles[i]!)).length;
    if (n > bestN) {
      bestN = n;
      bestI = i;
    }
  }
  if (!hasChorus && bestN < 2) return;
  const dominant = profiles[bestI]!;
  let seenMain = false;
  for (const item of items) {
    if (item.role !== "verse") continue;
    const profile = profileOf(item);
    if (sameShape(profile, dominant)) {
      seenMain = true;
      continue;
    }
    if (!seenMain) {
      seenMain = true;
      continue;
    }
    const copies = verses.filter((v) => v.key === item.key).length;
    if (copies !== 1) continue;
    item.role = profile.length <= 1 ? "tag" : "bridge";
  }
}

function profileOf(draft: Draft): number[] {
  return draft.slides.join("\n").split("\n").filter((l) => l.trim()).map(syllables);
}

function sameShape(a: number[], b: number[]): boolean {
  if (a.length === 0 || b.length === 0) return false;
  if (Math.abs(a.length - b.length) >= 2) return false;
  const n = Math.min(a.length, b.length);
  let close = 0;
  for (let i = 0; i < n; i++) if (Math.abs(a[i]! - b[i]!) <= 1) close++;
  return close / n >= 0.75;
}

/** 4, then 6, then 8, then 3 — whichever the syllable counts actually repeat. */
function stanzaPeriod(counts: number[]): number | null {
  if (counts.length < 8) return null;
  const rank = (p: number) => (p === 4 ? 0 : p === 6 ? 1 : p === 8 ? 2 : 3);
  let best: { p: number; score: number } | null = null;
  for (const p of [4, 6, 8, 3]) {
    if (counts.length % p !== 0 || counts.length / p < 2) continue;
    let n = 0;
    let ok = 0;
    for (let i = p; i < counts.length; i++) {
      n++;
      if (Math.abs(counts[i]! - counts[i - p]!) <= 1) ok++;
    }
    const score = n === 0 ? 0 : ok / n;
    if (score < 0.8) continue;
    if (!best || score > best.score + 0.02 || (Math.abs(score - best.score) <= 0.02 && rank(p) < rank(best.p))) {
      best = { p, score };
    }
  }
  return best?.p ?? null;
}

// --- Slides ------------------------------------------------------------------

/** Keep breaks the paste already made between couplets; pack everything else by twos. */
function slidesOf(stanzas: Stanza[]): string[] {
  if (
    stanzas.length > 1 &&
    stanzas.every((s) => s.block && s.lines.length >= 2 && s.lines.length <= 3)
  ) {
    return stanzas.flatMap((s) => packLines(s.lines).map((g) => g.join("\n")));
  }
  return packLines(stanzas.flatMap((s) => s.lines)).map((g) => g.join("\n"));
}

function tooWide(lines: string[]): boolean {
  return lines.join(" ").length > SLIDE_LIMIT || lines.some((l) => l.length > LINE_LIMIT);
}

/** Two lines a slide. A trailing three stays together when it still reads at a glance. */
function packLines(lines: string[]): string[][] {
  const out: string[][] = [];
  let i = 0;
  while (i < lines.length) {
    const rest = lines.length - i;
    if (rest === 3 && !tooWide(lines.slice(i, i + 3))) {
      out.push(lines.slice(i, i + 3));
      break;
    }
    const take = rest === 1 ? 1 : 2;
    out.push(lines.slice(i, i + take));
    i += take;
  }
  return out.filter((g) => g.some((l) => l.trim()));
}

function blocks(lines: string[]): Stanza[] {
  const out: Stanza[] = [];
  let cur: string[] = [];
  const flush = () => {
    if (cur.length > 0) out.push(makeStanza(cur, true));
    cur = [];
  };
  for (const line of lines) {
    if (!line.trim()) flush();
    else for (const part of expandSlashes(line)) cur.push(...breakLongLine(part));
  }
  flush();
  return out;
}

function makeStanza(lines: string[], block: boolean): Stanza {
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  return { lines: clean, key: normKey(clean), block };
}

function expandSlashes(line: string): string[] {
  if (!line.includes(" / ")) return [line.trim()];
  const parts = line.split(" / ").map((s) => s.trim()).filter(Boolean);
  return parts.length >= 2 ? parts : [line.trim()];
}

function breakLongLine(line: string): string[] {
  const trimmed = line.trim();
  if (trimmed.length <= LINE_LIMIT) return trimmed ? [trimmed] : [];
  return splitLong(trimmed);
}

function splitLong(line: string): string[] {
  if (line.length <= LINE_LIMIT) return [line];
  for (const marks of [".!?", ";:—–", ","]) {
    const parts = splitMarks(line, marks);
    if (parts.length > 1) return parts.flatMap((p) => (p.length < line.length ? splitLong(p) : wrapWords(p, 56)));
  }
  return wrapWords(line, 56);
}

function splitMarks(line: string, marks: string): string[] {
  const raw: string[] = [];
  let start = 0;
  for (let i = 0; i < line.length - 1; i++) {
    if (!marks.includes(line[i]!) || line[i + 1] !== " ") continue;
    const left = line.slice(start, i + 1).trim();
    if (!left) continue;
    raw.push(left);
    start = i + 2;
    while (start < line.length && line[start] === " ") start++;
    i = start - 1;
  }
  const tail = line.slice(start).trim();
  if (tail) raw.push(tail);
  if (raw.length < 2) return [line];
  const merged: string[] = [];
  for (const part of raw) {
    if (merged.length > 0 && (part.length < 12 || merged[merged.length - 1]!.length < 12)) {
      merged[merged.length - 1] += ` ${part}`;
    } else merged.push(part);
  }
  return merged.length >= 2 ? merged : [line];
}

function wrapWords(line: string, width: number): string[] {
  const words = line.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && next.length > width) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out.length > 0 ? out : [line];
}

// --- Names and order ---------------------------------------------------------

function numberSections(drafts: Draft[]): { pieces: Piece[]; seq: ParsedSection[] } {
  const byContent = new Map<string, ParsedSection>();
  const used = new Set<string>();
  const next = new Map<string, number>();
  const pieces: Piece[] = [];
  const seq: ParsedSection[] = [];

  for (const draft of drafts) {
    if (draft.slides.length === 0) continue;
    const content = `${draft.role}\u0000${draft.key}`;
    let sec = byContent.get(content);
    if (!sec) {
      let n = draft.explicit ?? (next.get(draft.role) ?? 0) + 1;
      if (!Number.isFinite(n) || n < 1) n = (next.get(draft.role) ?? 0) + 1;
      while (used.has(`${draft.role}:${n}`)) n++;
      sec = { type: draft.role, number: n };
      used.add(`${draft.role}:${n}`);
      next.set(draft.role, Math.max(next.get(draft.role) ?? 0, n));
      byContent.set(content, sec);
      pieces.push({ type: sec.type, number: sec.number, slides: draft.slides });
    }
    seq.push(sec);
  }
  return { pieces, seq };
}

function tagText(piece: Piece, pieces: Piece[]): string {
  const name = NAMES[piece.type] ?? "Other";
  const count = pieces.filter((p) => p.type === piece.type).length;
  if (piece.type === "verse" || count > 1 || piece.number > 1) return `${name} ${piece.number}`;
  return name;
}

/** "V1, C, V2, C, B, C". Empty when that is just the sections in body order. */
function playOrder(seq: ParsedSection[]): string {
  const distinct: ParsedSection[] = [];
  for (const s of seq) {
    if (!distinct.some((d) => d.type === s.type && d.number === s.number)) distinct.push(s);
  }
  const straight =
    seq.length === distinct.length &&
    seq.every((s, i) => s.type === distinct[i]!.type && s.number === distinct[i]!.number);
  if (straight) return "";
  const nums = new Map<string, Set<number>>();
  for (const s of seq) {
    const set = nums.get(s.type) ?? new Set<number>();
    set.add(s.number);
    nums.set(s.type, set);
  }
  return seq
    .map((s) => {
      const many = (nums.get(s.type)?.size ?? 0) > 1;
      const numbered = s.type === "verse" || many || s.number > 1;
      return numbered ? `${ABBREV[s.type]}${s.number}` : ABBREV[s.type];
    })
    .join(", ");
}

function normLine(s: string): string {
  let out = "";
  const lower = s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, "");
  for (const ch of lower) {
    if ((ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9")) out += ch;
    else if (ch !== "'") out += " ";
  }
  return out.replace(/ +/g, " ").trim();
}

function normKey(lines: string[]): string {
  return lines.map(normLine).filter(Boolean).join("\n");
}

/** Rough English syllables, enough to tell a metre from a different one. */
function syllables(line: string): number {
  const lower = line.toLowerCase();
  let word = "";
  let total = 0;
  const flush = () => {
    const w = word.replace(/'/g, "");
    word = "";
    if (!w) return;
    let groups = 0;
    let inVowel = false;
    for (const ch of w) {
      const vowel = "aeiouy".includes(ch);
      if (vowel && !inVowel) groups++;
      inVowel = vowel;
    }
    if (groups === 0) groups = 1;
    if (w.length > 2 && w.endsWith("e") && !w.endsWith("le") && groups > 1) groups--;
    total += groups;
  };
  for (const ch of lower) {
    if ((ch >= "a" && ch <= "z") || ch === "'") word += ch;
    else flush();
  }
  flush();
  return total;
}
