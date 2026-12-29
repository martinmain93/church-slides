/**
 * Chords above lyrics that wrap like ordinary text.
 *
 * The old layout printed two monospace rows (chords, then lyrics) that
 * couldn't wrap, so a long line ran off a phone's screen — worse at larger
 * text sizes. Here each chord is tied to the piece of lyric it's played on,
 * and whole words wrap: a word is never split between its syllables, so a
 * chord never ends up on a different line from its syllable.
 */

import type { PlacedChord } from "@/lib/chords/chart";

interface Piece {
  chord: string | null;
  text: string;
}

/**
 * Break a line into words (each keeping its trailing space), and each word
 * into pieces that start where a chord does. Exported for tests.
 */
export function chordWords(text: string, chords: PlacedChord[]): Piece[][] {
  const sorted = [...chords].sort((a, b) => a.pos - b.pos);
  // A chord past the end of the text still needs somewhere to sit.
  const padded = sorted.length && sorted[sorted.length - 1]!.pos >= text.length ? text + " " : text;
  const words: Piece[][] = [];
  const re = /\S+\s*|\s+/g;
  let m: RegExpExecArray | null;
  let ci = 0;
  while ((m = re.exec(padded))) {
    const start = m.index;
    const end = start + m[0].length;
    const word: Piece[] = [];
    let cursor = start;
    // Chords before this word's first character (e.g. at a leading space) go on it.
    while (ci < sorted.length && sorted[ci]!.pos < end) {
      const pos = Math.max(sorted[ci]!.pos, start);
      if (pos > cursor) word.push({ chord: null, text: padded.slice(cursor, pos) });
      // Several chords on one spot: stack them into one label.
      const here: string[] = [];
      while (ci < sorted.length && Math.max(sorted[ci]!.pos, start) === pos) here.push(sorted[ci++]!.chord);
      const next = ci < sorted.length && sorted[ci]!.pos < end ? Math.max(sorted[ci]!.pos, start) : end;
      word.push({ chord: here.join(" "), text: padded.slice(pos, next) });
      cursor = next;
    }
    if (cursor < end) word.push({ chord: null, text: padded.slice(cursor, end) });
    words.push(word);
  }
  // Chords beyond even the padded end.
  if (ci < sorted.length) words.push([{ chord: sorted.slice(ci).map((c) => c.chord).join(" "), text: "" }]);
  return words;
}

/** Roughly how wide some text is, in ems: enough to tell what fits over what. */
export function roughWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += /[iljtfrI.,'’!;:|\s]/.test(ch) ? 0.27 : /[mwMW]/.test(ch) ? 0.85 : /[A-Z0-9#]/.test(ch) ? 0.68 : 0.54;
  return w;
}

/** Clear space after a chord, in ems. */
const CHORD_GAP = 0.35;

/**
 * Let a chord wider than its syllable reach over the words after it, when
 * they have no chord of their own: "I once was lost" keeps its spacing under
 * a G. Those words join it, so they wrap together. A chord marked `over`
 * takes no room; the rest push the next chord along. Exported for tests.
 */
export function overhang(words: Piece[][]): (Piece & { over?: boolean })[][] {
  const out: (Piece & { over?: boolean })[][] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const last = word[word.length - 1]!;
    if (!last.chord) {
      out.push(word);
      continue;
    }
    const needed = roughWidth(last.chord) + CHORD_GAP;
    let room = roughWidth(last.text);
    let end = i;
    while (room < needed && words[end + 1]?.every((p) => !p.chord)) {
      end++;
      room += roughWidth(words[end]!.map((p) => p.text).join(""));
    }
    if (room < needed) {
      out.push(word);
      continue;
    }
    out.push([...word.slice(0, -1), { ...last, over: true }, ...words.slice(i + 1, end + 1).flat()]);
    i = end;
  }
  return out;
}

export function ChordLyrics({
  text,
  chords,
  showChords = true,
  chordClassName = "font-bold text-sky-400",
}: {
  text: string;
  chords: PlacedChord[];
  showChords?: boolean;
  chordClassName?: string;
}) {
  const withChords = showChords && chords.length > 0;
  if (!withChords) {
    return text === "" ? null : <div className="whitespace-pre-wrap break-words">{text}</div>;
  }
  // A chords-only line (intro, turnaround): the chords, spaced out, wrapping.
  if (text.trim() === "") {
    return (
      <div className={`flex flex-wrap gap-x-4 ${chordClassName}`}>
        {chords.map((c, i) => (
          <span key={i}>{c.chord}</span>
        ))}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-end" data-testid="chord-line">
      {overhang(chordWords(text, chords)).map((word, wi) => (
        <span key={wi} className="inline-flex items-end">
          {word.map((p, pi) => (
            <span key={pi} className="inline-flex flex-col">
              {/* Padding only under a chord, so a chord wider than its
                  syllable pushes the next one along instead of touching it. */}
              <span className={`min-h-[1.25em] whitespace-pre leading-tight ${p.chord ? `${p.over ? "w-0" : "pr-[0.35em]"} ${chordClassName}` : ""}`}>
                {p.chord ?? "\u200b"}
              </span>
              <span className="whitespace-pre leading-snug">{p.text}</span>
            </span>
          ))}
        </span>
      ))}
    </div>
  );
}
