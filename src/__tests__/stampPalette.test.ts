import { expect, it } from "vitest";

import { chordColor, numberColumns, numberedChords, paletteColumns, shouldStamp, type StampWord } from "@/lib/chords/stampPalette";
import { KEY_COLORS } from "@/lib/chords/keyColor";

it("numbers the seven chords of the key", () => {
  expect(numberedChords("C")).toEqual(["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
  expect(numberedChords("G")).toEqual(["G", "Am", "Bm", "C", "D", "Em", "F#dim"]);
  expect(numberedChords("Am")[0]).toBe("Am");
});

it("stacks a sus above its number and slots a chord between numbers", () => {
  const columns = paletteColumns("C", ["Csus4", "F#"]);
  const one = columns.find((c) => c.degree === 1)!;
  expect(one.basic).toBe("C");
  expect(one.alts).toEqual(["Csus4"]);
  const between = columns.findIndex((c) => c.basic === "F#");
  const four = columns.findIndex((c) => c.degree === 4);
  const five = columns.findIndex((c) => c.degree === 5);
  expect(between).toBeGreaterThan(four);
  expect(between).toBeLessThan(five);
});

it("writes a chord once, then again only at a new line", () => {
  const line: StampWord[] = [
    { chord: null, breakBefore: "none" },
    { chord: null, breakBefore: "none" },
    { chord: null, breakBefore: "line" },
    { chord: null, breakBefore: "none" },
  ];
  expect(shouldStamp(null, line[0], "G")).toBe(true);
  expect(shouldStamp("G", line[1], "G")).toBe(false);
  expect(shouldStamp("G", line[2], "G")).toBe(true);
  expect(shouldStamp("G", line[3], "G")).toBe(false);
  expect(shouldStamp("G", { chord: null, breakBefore: "none" }, "C")).toBe(true);
  expect(shouldStamp("G", { chord: "Am", breakBefore: "none" }, "G")).toBe(true);
  expect(shouldStamp("G", { chord: "G Gsus2", breakBefore: "none" }, "G")).toBe(true);
  expect(shouldStamp("G", { chord: "G", breakBefore: "none" }, "G")).toBe(false);
  expect(shouldStamp("2m", { chord: "2M", breakBefore: "none" }, "2m")).toBe(true);
  expect(numberColumns(["2M"]).find((c) => c.degree === 2)!.alts).toContain("2M");
});

it("keeps a used number chord on its degree when there is no key", () => {
  const columns = numberColumns(["4sus", "C"]);
  expect(columns.find((c) => c.degree === 4)!.alts).toEqual(["4sus"]);
  expect(numberColumns(["4maj7", "4sus"]).find((c) => c.degree === 4)!.alts).toEqual(["4sus", "4maj7"]);
  expect(columns.some((c) => c.basic === "C")).toBe(true);
  const between = numberColumns(["b7", "#4"]);
  const b7 = between.findIndex((c) => c.basic === "b7");
  const sharp4 = between.findIndex((c) => c.basic === "#4");
  expect(b7).toBeGreaterThan(between.findIndex((c) => c.degree === 6));
  expect(b7).toBeLessThan(between.findIndex((c) => c.degree === 7));
  expect(sharp4).toBeGreaterThan(between.findIndex((c) => c.degree === 4));
  expect(sharp4).toBeLessThan(between.findIndex((c) => c.degree === 5));
  expect(chordColor("1")).toBe(KEY_COLORS[0]);
  expect(chordColor("4")).toBe(KEY_COLORS[5]);
});
