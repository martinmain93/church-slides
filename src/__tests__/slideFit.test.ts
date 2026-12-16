import { describe, expect, it } from "vitest";

import { fitSlide, LINE_CAP, NO_FIT, SCALE_LIMIT } from "@/lib/slideFit";

/** A stand-in face: every character half an em wide. */
const measure = (line: string) => [...line].length * 0.5;
const AVAIL = 30; // em: 60 characters, of which 97% (58) are used

/** Width of a line under a fit, in em of the slide's base font. */
function widthAfter(line: string, fit: ReturnType<typeof fitSlide>, i: number): number {
  const extra = fit.lines[i];
  const chars = [...line].length;
  const gaps = line.trim().split(/\s+/).length - 1;
  const own = measure(line) + (extra ? chars * extra.letter + gaps * extra.word : 0);
  return own * fit.scale;
}

/** A line of exactly `n` characters, words of four. */
const line = (n: number) => "word ".repeat(n).slice(0, n - 1) + "s";

describe("evening out lines", () => {
  it("leaves a slide alone without room to measure", () => {
    expect(fitSlide("a b", ["a b"], measure, 0)).toBe(NO_FIT);
  });

  it("moves the size at most 10% towards the song's usual width", () => {
    const song = [line(40), line(40), line(40), line(20)];
    // 20 chars against a song of 40: wants 2x, gets +10%.
    expect(fitSlide(line(20), song, measure, AVAIL).scale).toBeCloseTo(1 + SCALE_LIMIT);
    // 44 against 40: comes down to exactly the song's width.
    expect(fitSlide(line(44), song, measure, AVAIL).scale).toBeCloseTo(40 / 44);
    // Already the song's width: unchanged.
    expect(fitSlide(line(40), song, measure, AVAIL).scale).toBeCloseTo(1);
  });

  it("never grows a slide into wrapping", () => {
    const song = [line(60), line(60), line(56)];
    const fit = fitSlide(line(56), song, measure, AVAIL);
    expect(fit.scale * measure(line(56))).toBeLessThanOrEqual(AVAIL * 0.97 + 1e-9);
    // A slide with a line already too long for the screen doesn't grow.
    const wrapping = fitSlide(`${line(70)}\n${line(20)}`, [line(60)], measure, AVAIL);
    expect(wrapping.scale).toBeLessThanOrEqual(1);
    expect(wrapping.lines[0]).toBeNull();
  });

  it("spaces near lines out to the width, words more than letters", () => {
    const lyrics = `${line(40)}\n${line(37)}`;
    const fit = fitSlide(lyrics, [lyrics], measure, AVAIL);
    expect(fit.scale).toBeCloseTo(1);
    expect(fit.lines[0]).toBeNull(); // already the width
    const near = fit.lines[1]!;
    expect(near.word).toBeCloseTo(near.letter * 4);
    expect(widthAfter(line(37), fit, 1)).toBeCloseTo(20);
  });

  it("shrinks a slide a little to keep a just-too-long line on one line", () => {
    const lyrics = `${line(62)}\n${line(40)}`;
    const fit = fitSlide(lyrics, [lyrics], measure, AVAIL);
    expect(fit.scale).toBeLessThanOrEqual(29.1 / 31);
    expect(fit.scale).toBeGreaterThanOrEqual(0.9);
    expect(widthAfter(line(62), fit, 0)).toBeLessThanOrEqual(29.1 + 1e-9);
  });

  it("keeps a line short when spacing it out would look wrong", () => {
    const lyrics = `${line(40)}\n${line(20)}`;
    const fit = fitSlide(lyrics, [lyrics], measure, AVAIL);
    expect(fit.lines[1]).toBeNull();
    // Just past the cap is also left alone.
    const cut = Math.floor(40 * (1 - LINE_CAP)) - 1;
    expect(fitSlide(`${line(40)}\n${line(cut)}`, [lyrics], measure, AVAIL).lines[1]).toBeNull();
  });

  it("squeezes a slightly long line in to the song's width", () => {
    const song = [line(40), line(40), line(40)];
    const lyrics = `${line(40)}\n${line(42)}`;
    const fit = fitSlide(lyrics, song, measure, AVAIL);
    // The size comes down for the long line, the other line opens to match.
    expect(widthAfter(line(42), fit, 1)).toBeCloseTo(20);
    expect(widthAfter(line(40), fit, 0)).toBeCloseTo(20);
  });

  it("never closes the gaps between words so far that words run together", () => {
    // Slides of one width, and one with longer lines: those get squeezed.
    const song = [line(40), line(40), line(40)];
    const lyrics = `${line(47)}\n${line(47)}`;
    const fit = fitSlide(lyrics, song, measure, AVAIL);
    expect(fit.lines.some((l) => l && l.word < 0)).toBe(true);
    for (const l of fit.lines) {
      // Letter spacing lands on the space too: the gap closes by both.
      if (l && l.word < 0) expect(-(l.letter + l.word)).toBeLessThanOrEqual(0.06 + 1e-9);
    }
  });
});
