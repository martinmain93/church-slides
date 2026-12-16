/**
 * Smart justify: evening out how wide the words sit on the screen.
 *
 * A song's slides come in all widths — one with long lines, the next with
 * short ones — and within a slide one line may run long and the next stop
 * short. With the look's `fit` on, two gentle corrections even that out:
 *
 *   1. The slide's text size moves by up to ±10% towards the song's usual
 *      width (the median of its slides' widest lines), so slides look alike
 *      across the song — or down to keep a line that's just too long on one
 *      line. Never so far up that a line would newly wrap.
 *   2. Each line's word and letter spacing stretches or squeezes to that
 *      width, words four times as much as letters, but only when the line is
 *      already within 12% of it. A line much shorter stays short: spread
 *      that far it would look gappy, not tidy.
 *
 * Widths are in em of the stage's font, measured by the caller (`measure`),
 * so this is pure and the same at any screen size. Lines too long for the
 * screen wrap (balanced by CSS) and are left alone.
 */

/** How far the text size may move for the song: ±10%. */
export const SCALE_LIMIT = 0.1;
/** How far off a line may be and still be spaced to the width: 12%. */
export const LINE_CAP = 0.12;
/** The most letters may open or close, in em, before it looks wrong. */
const MAX_LETTER = 0.05;
/** The most a gap between words may close, in em (letter spacing counts on
 * the space too): about a quarter of a space, so words never run together. */
const MAX_SQUEEZE = 0.06;
/** The share of the screen's width a line may be fitted to. */
const MARGIN = 0.97;
/** Word gaps move this many times as much as letter gaps. */
const WORD_TO_LETTER = 4;

/** Extra spacing for one line, in em of its own font. */
export interface LineFit {
  letter: number;
  word: number;
}

export interface SlideFit {
  /** Multiplier on the slide's text size. */
  scale: number;
  /** Per line of the slide's lyrics: its extra spacing, or null for none. */
  lines: (LineFit | null)[];
}

export const NO_FIT: SlideFit = { scale: 1, lines: [] };

const linesOf = (lyrics: string) => lyrics.split("\n");

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** How wide a line shows: a line too long for the screen wraps, balanced,
 * into rows of about equal width. */
function shown(w: number, room: number): number {
  return w <= room ? w : w / Math.ceil(w / room);
}

/** A slide's widest line as it shows. */
function widest(lines: string[], measure: (line: string) => number, room: number): number {
  let w = 0;
  for (const line of lines) if (line.trim()) w = Math.max(w, shown(measure(line), room));
  return w;
}

/**
 * The fit for one slide.
 *
 * @param lyrics  the slide's lines, `\n`-separated, as written (before caps)
 * @param song    every slide of its song (may be just this one)
 * @param measure a line's natural width in em, with the look's own spacing
 * @param avail   the width the lines have, in em
 */
export function fitSlide(
  lyrics: string,
  song: string[],
  measure: (line: string) => number,
  avail: number,
): SlideFit {
  const lines = linesOf(lyrics);
  if (!(avail > 0)) return NO_FIT;
  // Short of the full width: the measure is close, not exact, and a line
  // spaced to the last pixel would wrap.
  const room = avail * MARGIN;
  const widths = lines.map((l) => (l.trim() ? measure(l) : 0));
  const longest = Math.max(0, ...widths);
  if (longest <= 0) return NO_FIT;

  // A line a little too long for the screen: shrink the slide (within the
  // size budget) so it fits on one line rather than breaking.
  const shrinkToFit = longest > room && longest * (1 - SCALE_LIMIT) <= room;
  const wraps = longest > room && !shrinkToFit;
  const own = shrinkToFit ? longest : Math.max(0, ...widths.map((w) => shown(w, room)));
  if (own <= 0) return { scale: 1, lines: lines.map(() => null) };

  // 1. The song's usual width, and the size that moves this slide towards it.
  const songWidths = song.map((s) => widest(linesOf(s), measure, room)).filter((w) => w > 0);
  const target = Math.min(room, songWidths.length ? median(songWidths) : own);
  let scale = Math.min(1 + SCALE_LIMIT, Math.max(1 - SCALE_LIMIT, target / own));
  // Never grow into wrapping: not past the screen, and not at all while a
  // line wraps anyway.
  scale = Math.min(scale, wraps ? 1 : room / own);

  // 2. The width each line is spaced to: the song's, if this slide's widest
  // line now lands near it; otherwise the slide's own widest line.
  const scaled = own * scale;
  const lineTarget = Math.min(room, Math.abs(scaled - target) <= LINE_CAP * target ? target : scaled);

  const fits = lines.map((line, i): LineFit | null => {
    const w = widths[i]!;
    if (!line.trim() || w * scale > room) return null;
    const delta = lineTarget / scale - w; // in em of the line's own font
    if (Math.abs(delta) < 0.005) return null;
    if (Math.abs(delta) > LINE_CAP * (lineTarget / scale)) return null;
    const chars = [...line].length;
    const gaps = line.trim().split(/\s+/).length - 1;
    // Spread: words open more than letters. Squeezed: words close no more
    // than letters do, or the gaps between words disappear.
    const toLetter = delta > 0 ? WORD_TO_LETTER : 1;
    const letter = delta / (chars + toLetter * gaps);
    if (Math.abs(letter) > (delta > 0 ? MAX_LETTER : MAX_SQUEEZE / 2)) return null;
    return { letter, word: letter * toLetter };
  });
  return { scale, lines: fits };
}
