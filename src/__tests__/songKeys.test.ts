import { describe, expect, it } from "vitest";
import cases from "../../docs/server-protocol/song-keys-cases.json";
import { keyRangeHolds, keyHistories, keyToFill, parseKeyRange, playedKeys, storedKeyRange, usualKey } from "@/core/songKeys";

const history = (keys: (string | null)[]) => keys.map((key, i) => ({ key, at: 1_000 - i }));

describe("song keys, as every client works them out", () => {
  it.each(cases.usual)("usual key: $name", (c) => {
    expect(usualKey(history(c.history), c.written)).toBe(c.usual);
  });

  it.each(cases.ranges)("keys that work: $range", (c) => {
    const r = parseKeyRange(c.range);
    if (c.stored === null) {
      expect(r).toBeNull();
      return;
    }
    expect(storedKeyRange(r!)).toBe(c.stored);
    for (const k of c.in ?? []) expect(keyRangeHolds(r!, k)).toBe(true);
    for (const k of c.out ?? []) expect(keyRangeHolds(r!, k)).toBe(false);
  });

  it("counts spellings as one key, most used first", () => {
    const p = playedKeys(history(["Bb", "G", "A#", null, "G", "G"]));
    expect(p.map((k) => [k.key, k.count])).toEqual([["G", 3], ["Bb", 2]]);
  });

  it("reads service records, and fills in only a key services chose", () => {
    const h = keyHistories([
      { started_at: 1, songs: ["a", "b"], keys: { a: "D" } },
      { started_at: 2, songs: ["a"], keys: { a: "E" } },
    ]);
    expect(h.get("a")!.map((e) => e.key)).toEqual(["E", "D"]);
    expect(keyToFill(h.get("a"))).toBe("E");
    expect(keyToFill(h.get("b"))).toBeNull();
    expect(keyToFill(undefined)).toBeNull();
  });
});
