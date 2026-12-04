import { describe, expect, it } from "vitest";

import { buildLibraryIndex, matchingLine, recentSongs, searchLibrary, type LibrarySong } from "@/lib/band/librarySearch";

function song(id: string, title: string, body: string, extra: Partial<LibrarySong> = {}): LibrarySong {
  return { id, title, author: null, body, lastUsed: null, uses: 0, key: null, hasChart: false, ...extra };
}

const lib = buildLibraryIndex([
  song("watchman", "Watchman Tell Us", "[Verse 1]\nWatchman tell us of the night"),
  song("way", "Wayfarer's Song", "[Verse 1]\nWe walk the narrow road\n\n[Chorus]\nLantern bright and morning star", { uses: 9, lastUsed: 300 }),
  song("winter", "Winter Psalm", "[Verse 1]\nSnow upon the hills"),
  song("harvest", "Harvest Hymn", "[Verse 1]\nWe plough the fields\n\n[Chorus]\nEvery day the rain was faithful\nSo we will sing of all Your kindness", { lastUsed: 500 }),
  song("hills", "1,000 Hills (Praise The Maker)", "[Chorus]\nPraise the maker of the hills", { lastUsed: 100 }),
  song("advent", "Advent Hymn", "[Verse 1]\nAlleluia\nThe watchman sings"),
]);
const titles = (q: string) => searchLibrary(lib, q).map((h) => h.song.title);

describe("library search", () => {
  it("one letter: titles starting with it, A–Z", () => {
    expect(titles("w")).toEqual(["Watchman Tell Us", "Wayfarer's Song", "Winter Psalm"]);
    expect(titles("x")).toEqual([]);
  });

  it("ranks title matches above lyrics matches", () => {
    // "Watchman Tell Us" (title) before "Advent Hymn" (lyrics).
    expect(titles("watchman")).toEqual(["Watchman Tell Us", "Advent Hymn"]);
    expect(searchLibrary(lib, "watchman")[1]!.via).toBe("lyrics");
  });

  it("matches title words in any order, and ignores punctuation", () => {
    expect(titles("us watchman")[0]).toBe("Watchman Tell Us");
    expect(titles("1000")[0]).toBe("1,000 Hills (Praise The Maker)");
    expect(titles("praise the")[0]).toBe("1,000 Hills (Praise The Maker)");
  });

  it("finds songs by lyrics, and shows the matching line", () => {
    expect(titles("lantern bright")).toEqual(["Wayfarer's Song"]);
    expect(titles("faithful sing")).toEqual(["Harvest Hymn"]);
    expect(matchingLine(lib.entries[1]!.song, "lantern bright")).toBe("Lantern bright and morning star");
    // Words spread over two lines: the line holding most of them.
    expect(matchingLine(lib.entries[3]!.song, "faithful sing")).toBe("Every day the rain was faithful");
  });

  it("lists recently played songs before anything is typed", () => {
    expect(recentSongs(lib).map((s) => s.id)).toEqual(["harvest", "way", "hills"]);
  });

  // Timings mean something on a known machine, not on a shared cloud runner.
  // A tripwire for an order-of-magnitude regression only (typically ~60 ms):
  // a busy laptop easily doubles it, and the build's performance report
  // (scripts/perf_report.py) is where slower-than-usual gets flagged.
  it.skipIf(process.env.CI)("is fast enough to run on every keystroke", () => {
    const big = buildLibraryIndex(
      Array.from({ length: 1500 }, (_, i) =>
        song(`s${i}`, `Song number ${i}`, `[Verse 1]\n${"grace mercy love hope ".repeat(40)}line ${i}`),
      ),
    );
    const t0 = performance.now();
    for (const q of ["s", "so", "son", "grace", "mercy lo", "line 14"]) searchLibrary(big, q);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
