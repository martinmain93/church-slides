/**
 * Shared cases (data/fixtures/chords.json, service_rows.json): the chord rules' and
 * the services list's: what the
 * TypeScript rules (src/lib/chords) answer, which the Rust core
 * (crates/core/src/chords.rs) must answer too. src/__tests__/chordFixtures.test.ts
 * checks the TypeScript still gives these; rerun after changing the rules on purpose:
 *
 *   npx tsx scripts/chord_fixtures.ts
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { renderChordRows, serviceTranspose, type ChordChart } from "../src/lib/chords/chart";
import { keyChoices, keyPrefersFlats, parseChord, semitonesToKey, transposeChord, transposeKey } from "../src/lib/chords/chord";
import { keyFamily } from "../src/lib/chords/keyColor";
import { serviceRowDate, serviceRowItems } from "../src/lib/setlistName";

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
  const choices = ["G", "Em", "C#m", "Bb", "F#", "Gb", "Dm", "Ab"].map((key) => ({ key, choices: keyChoices(key) }));
  const families = [...keyNames, "Bbm", "G#m", "D/F#", ""].map((key) => ({ key, family: keyFamily(key) }));
  return { transpose, parse, flats, keyShift, toKey, rows, choices, families };
}

/** Midday UTC, so the local day is the same in any zone within 11 hours. */
const at = (y: number, m: number, d: number, h = 12) => Date.UTC(y, m - 1, d, h);

/** Service rows' wording (data/fixtures/service_rows.json), as the web lists them. */
export function serviceRowFixtures() {
  const now = at(2026, 12, 3);
  const row = (name: string, service_date: string | null, created_at: number, last_used_at: number | null, song_titles: string[], song_count?: number) =>
    ({ name, service_date, created_at, last_used_at, song_titles, ...(song_count === undefined ? {} : { song_count }) });
  const services = [
    row("Sunday 6 Dec", "2026-12-06", at(2026, 11, 29), null, ["Abide With Me", "Psalm 23"], 1),
    row("Evening prayer", "2026-12-06", at(2026, 11, 29), null, []),
    row("Sunday 3 Jan", "2027-01-03", at(2026, 12, 1), null, ["A"]),
    row("Sunday 7 Dec", "2025-12-07", at(2025, 12, 1), null, ["A", "B"]),
    row("New setlist", null, at(2026, 12, 3, 11), null, []),
    row("New setlist", null, at(2026, 12, 2, 9), null, ["A"]),
    row("Old draft", null, at(2026, 11, 20), null, ["A", "B", "C"], 3),
    row("Used", null, at(2026, 10, 1), at(2026, 11, 30), ["A"]),
    row("Last year", null, at(2025, 6, 1), at(2025, 6, 8), ["A"]),
    row("Moments", null, now - 30_000, null, []),
    row("Minutes", null, now - 25 * 60_000, null, []),
  ];
  return { now, rows: services.map((s) => ({ service: s, date: serviceRowDate(s, now), items: serviceRowItems(s) })) };
}

if (process.argv[1]?.endsWith("chord_fixtures.ts")) {
  const out = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "data", "fixtures", "chords.json");
  writeFileSync(out, JSON.stringify(chordFixtures(), null, 1) + "\n");
  const rows = path.join(path.dirname(out), "service_rows.json");
  writeFileSync(rows, JSON.stringify(serviceRowFixtures(), null, 1) + "\n");
  console.log(`wrote ${out} and ${rows}`);
}
