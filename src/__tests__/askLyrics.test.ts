import { describe, expect, it } from "vitest";

import { applyEdits, lineChanges, sectionsGone, unfoundLines } from "@/assistant/lyrics";

const SONG = "[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me\n\n[Chorus]\nI once was lost but now am found\nWas blind but now I see";

describe("sections a change leaves out", () => {
  it("sees a verse of one-line slides go, and blank lines when there are no labels", () => {
    const one = "Morning rises over water\n\nSilver branches gently bending";
    const two = "Evening settles across valleys\n\nQuiet voices softly ending";
    expect(sectionsGone(`[Verse 1]\n${one}\n\n[Verse 2]\n${two}`, `[Verse 1]\n${one}`)).toEqual([two]);
    const plain = two.replace("\n\n", "\n");
    expect(sectionsGone(`${one}\n\n${plain}`, one)).toEqual([plain]);
    expect(sectionsGone(`[Verse 1]\n${one}`, `[Chorus]\n${one}`)).toEqual([]);
  });
});

describe("small edits to a song's words", () => {
  it("makes them all, or none", () => {
    expect(applyEdits("a - mazing grace\nhow sweet", [{ find: "a - mazing", replace: "amazing" }])).toBe("amazing grace\nhow sweet");
    expect(() => applyEdits(SONG, [{ find: "sweet", replace: "kind" }, { find: "not there", replace: "x" }])).toThrow(/Edit 2.*isn't in the song/s);
  });
  it("won't guess which one when the text is there twice", () => {
    expect(() => applyEdits(SONG, [{ find: "now", replace: "then" }])).toThrow(/there 2 times/);
    expect(applyEdits(SONG, [{ find: "now", replace: "then", all: true }])).toContain("Was blind but then I see");
  });
  it("forgives curly quotes and spacing, and takes $ as it is", () => {
    expect(applyEdits("It\u2019s  the Lord\u2019s day", [{ find: "It's the Lord's", replace: "$1 It's $& the Lord's" }])).toBe("$1 It's $& the Lord's day");
  });
  it("relabels sections and splits slides", () => {
    const next = applyEdits(SONG, [{ find: "[Chorus]", replace: "[Verse 2]" }, { find: "found\nWas", replace: "found\n\nWas" }]);
    expect(next).toContain("[Verse 2]\nI once was lost but now am found\n\nWas blind");
    expect(lineChanges(SONG, next)[0]).toEqual({ before: "[Chorus]", after: "[Verse 2]" });
  });
});

describe("where a song's words come from", () => {
  const sheet = "Verse 1\nG       C      G\nA - maz - ing grace how sweet the sound\n[D]That saved a [G]wretch like me\nThro' many dangers toils and snares";
  it("takes the sheet's own words, however they're broken up for chords", () => {
    expect(unfoundLines("[Verse 1]\nAmazing grace, how sweet the sound\nThat saved a wretch like me", [sheet])).toEqual([]);
  });
  it("takes a misread letter put right", () => {
    expect(unfoundLines("Through many dangers, toils and snares", [sheet])).toEqual([{ line: "Through many dangers, toils and snares", words: ["through"] }]);
    expect(unfoundLines("Amazing grace how sweet the sound", ["Amazimg grace how swete the sound"])).toEqual([]);
  });
  it("refuses a line nobody gave it", () => {
    const found = unfoundLines(`${SONG}\n\n[Verse 2]\nThe earth shall soon dissolve like snow`, [SONG, "fix the second verse"]);
    expect(found).toHaveLength(1);
    expect(found[0]!.words).toEqual(expect.arrayContaining(["earth", "dissolve", "snow"]));
  });
  it("refuses a new line pieced together from a song's common words", () => {
    expect(unfoundLines("now the sound that was me saved", [SONG])).toEqual([{ line: "now the sound that was me saved", words: [] }]);
  });
  it("takes what the person typed", () => {
    expect(unfoundLines("The earth shall soon dissolve like snow", [SONG, 'the missing line is "the earth shall soon dissolve like snow"'])).toEqual([]);
  });
  it("ignores labels and blank lines, and reads other alphabets", () => {
    expect(unfoundLines("[Bridge 2]\n\n", [])).toEqual([]);
    expect(unfoundLines("Señor, ten piedad", ["Senor ten piedad"])).toEqual([]);
    expect(unfoundLines("奇异恩典", ["奇异恩典 何等甘甜"])).toEqual([]);
    expect(unfoundLines("何等甘甜", ["奇异恩典"])).toHaveLength(1);
  });
});
