/**
 * The chord rules' shared cases (data/fixtures/chords.json): what the
 * TypeScript rules (src/lib/chords) answer, which the Rust core
 * (crates/core/src/chords.rs) must answer too. src/__tests__/chordFixtures.test.ts
 * checks the TypeScript still gives these; rerun after changing the rules on purpose:
 *
 *   npx tsx scripts/chord_fixtures.ts
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { renderChordRows, serviceTranspose, type ChordChart } from "../src/lib/chords/chart";
import { keyPrefersFlats, parseChord, semitonesToKey, transposeChord, transposeKey } from "../src/lib/chords/chord";

export function chordFixtures() {
  const symbols = ["G", "Em7", "D/F#", "Bb", "F#m7b5", "Csus4", "G(add9)", "(Am)", "C/E", "G#m7/D#m", "Ebmaj7", "Bm", "Dsus2/F#", "C♯m", "B♭", "Gmaj7", "A2", "E7(#9)", "N.C.", "Hello", "A)", "Be"];
  const shifts = [0, 1, 2, 3, -2, 5, -5, 7, 12, -13];
  const keys = ["G", "F", "Bb", "E", "Dm", "Ebm", "F#", "Gb", null];
  const transpose = [];
  for (const symbol of symbols) for (const semitones of shifts) for (const key of keys) {
    transpose.push({ symbol, semitones, key, out: transposeChord(symbol, semitones, key) });
  }
  const parse = symbols.map((s) => ({ symbol: s, chord: parseChord(s) !== null }));
  const keyNames = ["C", "G", "D", "A", "E", "B", "F#", "Db", "Ab", "Eb", "Bb", "F", "Am", "Em", "Bm", "F#m", "Dm", "Gm", "Cm", "Gb", "Ebm", "C#m", "nope"];
  const flats = keyNames.map((key) => ({ key, flats: keyPrefersFlats(key) }));
  const keyShift = [];
  for (const key of keyNames) for (const semitones of [0, 1, 3, -3, 6, 11]) keyShift.push({ key, semitones, out: transposeKey(key, semitones) });
  const toKey = [];
  for (const from of [...keyNames, null]) for (const to of ["G", "Bb", "E", "Em", "C#m", null, "x"]) {
    const chart = { version: 1, key: from, tempo: null, time: null, sections: [] } as ChordChart;
    toKey.push({ from, to, up: semitonesToKey(from, to), service: serviceTranspose(chart, to) });
  }
  const lines = [
    { text: "Amazing grace how sweet the sound", chords: [{ pos: 0, chord: "G" }, { pos: 14, chord: "G7" }, { pos: 22, chord: "C" }] },
    { text: "Hi there", chords: [{ pos: 0, chord: "Gmaj7" }, { pos: 1, chord: "D/F#" }, { pos: 3, chord: "Em" }] },
    { text: "", chords: [{ pos: 0, chord: "G" }, { pos: 4, chord: "D" }, { pos: 8, chord: "Em" }] },
    { text: "Short", chords: [{ pos: 9, chord: "C" }] },
    { text: "words only", chords: [] },
    { text: "out of order", chords: [{ pos: 7, chord: "D" }, { pos: 0, chord: "C" }] },
  ];
  const rows = lines.map((line) => ({ line, rows: renderChordRows(line) }));
  return { transpose, parse, flats, keyShift, toKey, rows };
}

if (process.argv[1]?.endsWith("chord_fixtures.ts")) {
  const out = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "data", "fixtures", "chords.json");
  writeFileSync(out, JSON.stringify(chordFixtures(), null, 1) + "\n");
  console.log(`wrote ${out}`);
}
