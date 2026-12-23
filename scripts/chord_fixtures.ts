/**
 * Shared cases (data/fixtures/chords.json, service_rows.json, peer_plan.json,
 * service_naming.json, service_items.json, slide_order.json, fits_next.json): the
 * chord rules', the services list's and Nearby's matching of incoming songs: what the
 * TypeScript rules (src/lib/chords) answer, which the Rust core
 * (crates/core/src/chords.rs) must answer too. src/__tests__/chordFixtures.test.ts
 * checks the TypeScript still gives these; rerun after changing the rules on purpose:
 *
 *   npx tsx scripts/chord_fixtures.ts
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { fitsAfter } from "../src/lib/band/fitsNext";
import { chordCounts, renderChordRows, serviceTranspose, type ChordChart } from "../src/lib/chords/chart";
import { keyChoices, keyPrefersFlats, parseChord, semitonesToKey, transposeChord, transposeKey } from "../src/lib/chords/chord";
import { keyFamily } from "../src/lib/chords/keyColor";
import { normalizeTitle } from "../src/lib/chords/import/plan";
import { normalizeBody, planSetlistSync } from "../src/lib/peerSync/plan";
import { copiedService, lastService, nameForDate, newService, nextServiceDate, serviceRowDate, serviceRowItems, uniqueName } from "../src/lib/setlistName";
import type { BundleSong, SetlistBundle, SongRow } from "../src/lib/tauri";
import { checkReference } from "../src/core/bibleBooks";
import { readingSlides, textSlides } from "../src/lib/serviceItemContent";
import { parseSong } from "../src/lib/parseSong";
import { formatSlideOrder, parseSlideOrder, resolveSlideSequence } from "../src/lib/slideSequence";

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
  const played = [symbols, ["(G)", "Cma7", "Dmadd9", "Emin7", "A-7", "Bmaj7", "G", "1", "6m"], []];
  const counts = played.map((all) => {
    const chart: ChordChart = {
      version: 1, key: "G", tempo: null, time: null,
      sections: [{ label: "Verse 1", stanzas: [[{ text: "", chords: all.map((chord, pos) => ({ pos, chord })) }]] }],
    };
    return { chart, counts: chordCounts(chart) };
  });
  return { transpose, parse, flats, keyShift, toKey, rows, choices, families, counts };
}

/** "Fits next" (data/fixtures/fits_next.json): the web's suggestions, which
 * the Rust core must give the iPhone app too. The library is most used first. */
export function fitsNextFixtures() {
  const song = (id: string, key: string | null, tempo: number | null, time: string | null, hasChart = true) => ({ id, title: id, key, tempo, time, hasChart });
  const library = [
    song("g-slow", "G", 72, "4/4"), song("em", "Em", 75, "4/4"), song("d-fast", "D", 140, "4/4"), song("a", "A", 70, "4/4"),
    song("a-words", "A", 70, "4/4", false), song("bb-waltz", "Bb", 90, "3/4"), song("f-six", "F", 88, "6/8"), song("f#", "F#", 72, "C"),
    song("tempo-only", null, 74, null), song("time-only", null, null, "4 / 4"), song("key-only", "C", null, null), song("nothing", null, null, null),
    song("odd-key", "nope", 73, "common"), song("cut", "E", 100, "cut"), song("g-again", "G", 72, "4/4"), song("c#m", "C#m", 68.5, "4/4"),
    song("f♯m", "F♯m", 73, "4/4"), song("e♭m", "E♭m", 72, "4/4"),
  ].map((s, i, all) => ({ ...s, uses: all.length - i }));
  const now = [];
  for (const key of ["G", "E", "Em", "Bb", "F#m", "Db", "E♭m", null]) for (const tempo of [72, 95, null]) for (const time of ["4/4", "6/8", "2/2", null]) now.push({ key, tempo, time });
  return {
    library: library.map(({ uses: _uses, ...s }) => s),
    cases: now.map((n) => ({
      now: n,
      leaveOut: ["g-slow"],
      fits: fitsAfter(n, library, new Set(["g-slow"]), 6).map((f) => ({ id: f.song.id, reason: f.reason, key: f.key, semitones: f.semitones })),
    })),
  };
}

/** The Rust fixture clock is UTC. Give the web rules the same wall clock in
 * their own (local) zone rather than assuming UTC noon is always the same day. */
const at = (y: number, m: number, d: number, h = 12) => Date.UTC(y, m - 1, d, h);
function localClock(ms: number): Date {
  const d = new Date(ms);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
}
function localService<T extends { created_at: number; last_used_at: number | null }>(s: T): T {
  return { ...s, created_at: +localClock(s.created_at), last_used_at: s.last_used_at === null ? null : +localClock(s.last_used_at) };
}

/** Service rows' wording (data/fixtures/service_rows.json), as the web lists them. */
export function serviceRowFixtures() {
  const now = at(2026, 12, 3);
  const row = (name: string, service_date: string | null, created_at: number, last_used_at: number | null, song_titles: string[], song_count?: number) =>
    ({ name, service_date, created_at, last_used_at, song_titles, ...(song_count === undefined ? {} : { song_count }) });
  const services = [
    row("Sunday 6 Dec", "2026-12-06", at(2026, 11, 29), null, ["Abide With Me", "Psalm 23"], 1),
    row("Evening prayer", "2026-12-06", at(2026, 11, 29), null, []),
    row("D-Sunday 13 Dec", "2026-12-13", at(2026, 11, 29), null, ["A"]),
    row("Sunday 3 Jan", "2027-01-03", at(2026, 12, 1), null, ["A"]),
    row("Sunday 7 Dec", "2025-12-07", at(2025, 12, 1), null, ["A", "B"]),
    row("New setlist", null, at(2026, 12, 3, 11), null, []),
    row("New setlist", null, at(2026, 12, 2, 9), null, ["A"]),
    row("Old draft", null, at(2026, 11, 20), null, ["A", "B", "C"], 3),
    row("Readings only", "2026-12-20", at(2026, 12, 1), null, ["Psalm 23", "Notices"], 0),
    row("Used", null, at(2026, 10, 1), at(2026, 11, 30), ["A"]),
    row("Last year", null, at(2025, 6, 1), at(2025, 6, 8), ["A"]),
    row("Moments", null, now - 30_000, null, []),
    row("Minutes", null, now - 25 * 60_000, null, []),
  ];
  return { now, rows: services.map((s) => ({ service: s, date: serviceRowDate(localService(s), +localClock(now)), items: serviceRowItems(s) })) };
}

/** Naming and dating a new or copied service (data/fixtures/service_naming.json). */
export function serviceNamingFixtures() {
  const row = (id: string, name: string, service_date: string | null, created_at: number, last_used_at: number | null = null) =>
    ({ id, name, service_date, created_at, last_used_at });
  const now = at(2026, 12, 3); // a Thursday
  const services = [
    row("a", "Sunday 6 Dec", "2026-12-06", at(2026, 11, 29)),
    row("b", "Sunday 13 Dec", null, at(2026, 11, 30)),
    row("c", "Evening prayer", "2026-11-29", at(2026, 11, 20), at(2026, 11, 29)),
    row("d", "Sunday 29 Nov", "2026-11-29", at(2026, 11, 22), at(2026, 11, 29)),
    row("e", "Youth night", null, at(2026, 10, 1)),
  ];
  const local = services.map(localService);
  const days = [at(2026, 12, 3), at(2026, 12, 6), at(2026, 12, 7), at(2026, 12, 31), at(2027, 1, 2)];
  return {
    now,
    today: "2026-12-03",
    services,
    next: days.map((d) => ({ today: new Date(d).toISOString().slice(0, 10), next: nextServiceDate(localClock(d)) })),
    unique: [
      { base: "Sunday 6 Dec", taken: ["sunday 6 dec", "Sunday 6 Dec (2)"], out: uniqueName("Sunday 6 Dec", ["sunday 6 dec", "Sunday 6 Dec (2)"]) },
      { base: "New", taken: [" Other "], out: uniqueName("New", [" Other "]) },
    ],
    created: newService(local, localClock(now)),
    copies: local.map((s) => ({ source: s.id, copy: copiedService(s, local, localClock(now)) })),
    renamed: [
      { name: "Sunday 6 Dec", date: "2026-12-20", out: nameForDate("Sunday 6 Dec", "2026-12-20", services.map((s) => s.name)) },
      { name: "Sunday 6 Dec (2)", date: "2026-12-13", out: nameForDate("Sunday 6 Dec (2)", "2026-12-13", services.map((s) => s.name)) },
      { name: "Carols", date: "2026-12-20", out: nameForDate("Carols", "2026-12-20", []) },
    ],
    last: lastService(local, "2026-12-03")?.id ?? null,
    lastOnTheDay: lastService(local, "2026-12-06")?.id ?? null,
  };
}

/** Bible references typed into a service, and a text item's slides
 * (data/fixtures/service_items.json). */
export function serviceItemFixtures() {
  const typed = [
    "", "   ", "ps 23", "Psalm 151", "psalms 23:1-6", "jn 3:16-17", "John 3:16–16", "John 3.16", "john 3v16", "JOHN 3 V 16",
    "1 cor 13", "1cor 13:4", "I Corinthians 13", "ii kings 2:11", "III John 4", "Third John 2", "first peter 1:3", "2nd tim 3:16",
    "1st john 1:9", "Jude 24", "Jude 1:24", "Obadiah 2", "Philemon 1", "Hezekiah 4:2", "j 3:16", "jo 1:1", "jud 5", "Ma 1",
    "Song of Solomon 2:4", "sos 1", "song 2", "Rev. 21:4", "ps. 23", "John 0", "John 22", "John 3:0", "John 3:17-16",
    "John 3:16 - 18", "John 3:16—18", "John", "3:16", "4 john 1", "John 1234", "John 3:", "Mt 5:3-12", "phil 4:13",
    "  romans   8:28  ", "Sirach 1", "wisdom of solomon 3", "Hab 2:14", "rom 8,28", "o'brien 1", "Revelations 1:1",
  ];
  const bodies = ["", "Welcome", "[Verse 1]\nOne line\n\nAnother slide", "First block\nsecond line\n\n\nThird", "[Creed]\nWe believe"];
  return {
    references: typed.map((t) => ({ typed: t, checked: checkReference(t) })),
    text: [[], ["Welcome"], ["Notices", "Coffee after"]].map((lines) => ({ lines, slides: JSON.parse(textSlides(lines)) })),
    readings: bodies.map((body) => ({ body, slides: JSON.parse(readingSlides(body)) })),
  };
}

/** Sung order (data/fixtures/slide_order.json): the same answers as
 * `src/lib/slideSequence.ts`, which the Rust core is held to. */
export function slideOrderFixtures() {
  const song = [
    "[verse 1]",
    "Verse one slide one",
    "",
    "[verse 1]",
    "Verse one slide two",
    "",
    "[chorus]",
    "Chorus line",
    "",
    "[verse 2]",
    "Verse two line",
    "",
    "[bridge]",
    "Bridge line",
  ].join("\n");
  const twice = "[Chorus]\nC one\n\nC two\n\n[Verse 1]\nV one\n\n[Chorus]\nC one\n\nC two";
  const cafe = "[Café2]\nBonjour\n\n[Verse 1]\nAmazing grace";
  const orders = [null, "", "   ", "V1, C, V2, B", "V1  C ,, V2", "Pre-Chorus 2", "Ending", "instrumental", "Café2", "V\u2014"];
  const slide = (body: string, order: string | null) => ({
    body,
    order,
    slides: resolveSlideSequence(body, order).map((sl) => ({
      type: sl.section.type,
      number: sl.section.number,
      order_in_song: sl.order_in_song,
      order_in_section: sl.order_in_section,
      lyrics: sl.lyrics,
    })),
  });
  return {
    parsed: orders.map((spec) => ({ spec, sections: parseSlideOrder(spec) })),
    formatted: [
      parseSlideOrder("V1, C, V2, B"),
      parseSlideOrder("V1, V2, V3, C, B"),
      parseSlideOrder("C1, C2"),
      parseSlideOrder("C, C"),
      parseSlideOrder("P2"),
      parseSlideOrder("instrumental"),
      parseSong(song).section_order,
    ].map((sections) => ({ sections, spec: formatSlideOrder(sections) })),
    sequences: [
      slide(song, null),
      slide(song, ""),
      slide(song, "V1"),
      slide(song, "C, V2, C"),
      slide(song, "C, V9, B"),
      slide(song, "C, C"),
      slide(twice, null),
      slide(twice, "C"),
      slide(cafe, "V1, Café2"),
    ],
  };
}

/** How songs from another device are matched to this library (data/fixtures/peer_plan.json). */
export function peerPlanFixtures() {
  const titles = [
    "10,000 Reasons (Bless The Lord)", "It Is Well [Live]", "Jesus’ Name", "  Holy, Holy,  Holy! ", "1.000 Hills", "Café Hymn",
    "Be Thou My Vision (Slane)", "A(b)c", "Open (unclosed", "3,14 Pi", "Über Alles", "O'Brien's Song", "Ten 1,0000", "",
  ];
  const bodies = ["a\r\nb", "  a   b  \n\n\n\nc ", "x\ty\r\n", "\n\nhello\n\n"];
  const songRow = (id: string, title: string, body_text: string, extra: Partial<SongRow> = {}) =>
    ({ id, title, body_text, ccli: null, author: null, copyright: null, default_tempo_wps: null, slide_order: null, created_at: 0, updated_at: 0, ...extra }) as SongRow;
  const incoming = (ref_id: string, title: string, body_text: string, extra: Partial<BundleSong> = {}) =>
    ({ ref_id, title, body_text, slide_order: null, ccli: null, author: null, copyright: null, default_tempo_wps: null, chart: null, ...extra }) as BundleSong;
  const library = [
    songRow("l1", "Harbour Light", "[V1]\nThe harbour light"),
    songRow("l2", "Harbour Light", "[V1]\nThe harbour light is burning"),
    songRow("l3", "Open Fields (Live)", "[C]\nOpen fields", { slide_order: "V1, C" }),
    songRow("l4", "Some Other Title", "[V1]\nWords", { ccli: "12345" }),
  ];
  const bundle = {
    songs: [
      incoming("a", "Harbour Light", "[V1]\r\nThe harbour light is burning  "),
      incoming("b", "harbour light", "[V1]\nDifferent words"),
      incoming("c", "Open Fields", "[C]\nOpen fields", { slide_order: "v1,c" }),
      incoming("d", "Open Fields", "[C]\nOpen fields", { slide_order: "C" }),
      incoming("e", "Renamed", "[V1]\nWords", { ccli: " 12345 " }),
      incoming("f", "Brand New", "[V1]\nNew"),
    ],
  } as SetlistBundle;
  const plan = planSetlistSync(bundle, library).map((r) => ({ ref_id: r.song.ref_id, kind: r.kind, match: r.kind === "new" ? null : r.match.id }));
  return {
    titles: titles.map((title) => ({ title, normalized: normalizeTitle(title) })),
    bodies: bodies.map((body) => ({ body, normalized: normalizeBody(body) })),
    library,
    bundle: bundle.songs,
    plan,
  };
}

if (process.argv[1]?.endsWith("chord_fixtures.ts")) {
  const out = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "data", "fixtures", "chords.json");
  writeFileSync(out, JSON.stringify(chordFixtures(), null, 1) + "\n");
  const rows = path.join(path.dirname(out), "service_rows.json");
  writeFileSync(rows, JSON.stringify(serviceRowFixtures(), null, 1) + "\n");
  writeFileSync(path.join(path.dirname(out), "service_naming.json"), JSON.stringify(serviceNamingFixtures(), null, 1) + "\n");
  writeFileSync(path.join(path.dirname(out), "service_items.json"), JSON.stringify(serviceItemFixtures(), null, 1) + "\n");
  writeFileSync(path.join(path.dirname(out), "slide_order.json"), JSON.stringify(slideOrderFixtures(), null, 1) + "\n");
  writeFileSync(path.join(path.dirname(out), "fits_next.json"), JSON.stringify(fitsNextFixtures(), null, 1) + "\n");
  const peer = path.join(path.dirname(out), "peer_plan.json");
  writeFileSync(peer, JSON.stringify(peerPlanFixtures(), null, 1) + "\n");
  console.log(`wrote ${out}, ${rows} and ${peer}`);
}
