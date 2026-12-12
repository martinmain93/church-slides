import { describe, expect, it } from "vitest";

import { paletteAt, toneIsLight } from "@/lib/tones";

// The look editor has no colour picker: the words' colour follows the theme
// and the tone. So instead of a contrast warning nobody could ever see, every
// tone is held to WCAG AA (4.5:1) here, at its brightest (or darkest) spot.

type RGB = [number, number, number];

function luminance([r, g, b]: RGB): number {
  const f = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const over = (top: readonly number[], under: readonly number[]): RGB =>
  [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!)) as RGB;

describe("moving colour's tones", () => {
  it("keep the words at least 4.5:1 against every light, and the two strongest together", () => {
    for (let i = -100; i <= 100; i++) {
      const tone = i / 100;
      const p = paletteAt(tone);
      const ink: RGB = toneIsLight(tone) ? [0x16, 0x16, 0x1e] : [255, 255, 255];
      const lights = [...p.lights].sort((a, b) =>
        toneIsLight(tone) ? luminance(a as unknown as RGB) - luminance(b as unknown as RGB) : luminance(b as unknown as RGB) - luminance(a as unknown as RGB),
      );
      const spots = [...p.lights.map((l) => over(l, p.base)), over(lights[0]!, [...over(lights[1]!, p.base), 1])];
      for (const spot of spots) expect(contrast(spot, ink), `tone ${tone}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
