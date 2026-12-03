import { describe, expect, it } from "vitest";

import { driftBackground, paletteAt, toneIsLight, toneName, toneTrack } from "@/lib/tones";

/** Relative luminance of a palette's sky, 0..1. */
function skyLuma(tone: number): number {
  const [r, g, b] = paletteAt(tone).base;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

describe("moving colour tones", () => {
  it("keeps the shipped northern lights in the middle", () => {
    expect(toneName(0)).toBe("Northern lights");
    expect(driftBackground(0)).toContain("rgba(7, 10, 24, 1)");
  });

  it("names a palette at every stop", () => {
    expect([-1, -2 / 3, -1 / 3, 1 / 3, 2 / 3, 1].map(toneName)).toEqual([
      "Dusk",
      "Night sky",
      "Forest",
      "Blue sky",
      "Sunset",
      "Golden hour",
    ]);
    expect(toneName(0.1)).toBe("Morning mist");
  });

  it("is a dark sky left of the middle and a light one right of it, all the way along", () => {
    for (let t = -1; t <= 0; t += 0.05) {
      expect(toneIsLight(t)).toBe(false);
      expect(skyLuma(t)).toBeLessThan(0.1);
    }
    for (let t = 0.05; t <= 1; t += 0.05) {
      expect(toneIsLight(t)).toBe(true);
      expect(skyLuma(t)).toBeGreaterThan(0.75);
    }
  });

  it("blends smoothly within a side", () => {
    const a = paletteAt(0.4).base;
    const b = paletteAt(0.41).base;
    expect(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])).toBeLessThan(10);
  });

  it("draws a track with a hard switch at the middle", () => {
    expect(toneTrack()).toMatch(/^linear-gradient\(to right, /);
    expect(toneTrack()).toContain(" 50.0%");
  });
});
