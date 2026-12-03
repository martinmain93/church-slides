import { describe, expect, it } from "vitest";

import { emptyChart, type ChordChart } from "@/lib/chords/chart";
import { inferKey } from "@/lib/chords/import/inferKey";

function chartOf(...lines: string[]): ChordChart {
  return {
    ...emptyChart(),
    sections: [{
      label: "Verse",
      stanzas: [lines.map((l) => ({ text: "la", chords: l.split(" ").map((chord, pos) => ({ pos, chord })) }))],
    }],
  };
}

describe("inferKey", () => {
  it("reads the keys of real sheets that never wrote one", () => {
    // I Will Rejoice: opens on IV, all diatonic to C.
    expect(inferKey(chartOf("F C", "Em Am", "F C", "G Am", "F C G Am", "F C G"))).toBe("C");
    // I Could Sing Of Your Love Forever: sus chords fit either quality.
    expect(inferKey(chartOf("D Em G Asus", "D Em G Asus D"))).toBe("D");
    // The Heart Of Worship.
    expect(inferKey(chartOf("D A Em A", "D A Em", "Em D/F# A", "A A/C# D", "Em G A D"))).toBe("D");
  });

  it("names a minor key when the song lives on vi", () => {
    expect(inferKey(chartOf("Am F C G", "Am F C G", "Am F G Am"))).toBe("Am");
  });

  it("gives no key rather than a wrong one", () => {
    expect(inferKey(chartOf("G C"))).toBeNull();
    // Chromatic wandering no single key explains.
    expect(inferKey(chartOf("C Eb F# A", "Db E G Bb"))).toBeNull();
  });
});

describe("a medley's key", () => {
  // Two songs: the first in E minor (with its major V, B), the second in A minor.
  const medley: ChordChart = {
    ...emptyChart(),
    sections: [
      { label: "Verse 1", stanzas: [["Em C Am6 Bsus B", "Em D/F# G Am B Em"].map((l) => ({ text: "la", chords: l.split(" ").map((chord, pos) => ({ pos, chord })) }))] },
      { label: "Verse 2", stanzas: [["Am F", "Dm6 E7", "Am E7", "Am Dm7", "G C", "F E7 Am"].map((l) => ({ text: "la", chords: l.split(" ").map((chord, pos) => ({ pos, chord })) }))] },
    ],
  };

  it("is the key it opens in, when the sheet is a medley", () => {
    expect(inferKey(medley, { medley: true })).toBe("Em");
  });

  it("is no key for an ordinary song that wanders, rather than a guess", () => {
    expect(inferKey(medley)).toBeNull();
  });
});

it("finds a medley's opening key past a short intro", () => {
  const sec = (label: string, lines: string[]) => ({ label, stanzas: [lines.map((l) => ({ text: "la", chords: l.split(" ").map((chord, pos) => ({ pos, chord })) }))] });
  const chart: ChordChart = {
    ...emptyChart(),
    sections: [sec("Intro", ["Em C"]), sec("Verse 1", ["Em C Am B", "Em D G B Em"]), sec("Verse 2", ["Bb Eb F Bb", "Gm Cm F Bb Eb F Bb"])],
  };
  expect(inferKey(chart, { medley: true })).toBe("Em");
});
