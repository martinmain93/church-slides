import { describe, expect, it } from "vitest";

import { KEY_COLORS, keyFamily } from "@/lib/chords/keyColor";

describe("keyColor", () => {
  it("has a colour of its own for each of the twelve roots", () => {
    expect(new Set(KEY_COLORS).size).toBe(12);
  });

  it("puts a key with the major key that shares its signature", () => {
    expect(keyFamily("C#")).toBe(keyFamily("Db"));
    expect(keyFamily("A♭")).toBe(keyFamily("Ab"));
    expect(keyFamily("Am")).toBe(keyFamily("C"));
    expect(keyFamily("F#m")).toBe(keyFamily("A"));
    expect(keyFamily("Cmin")).toBe(keyFamily("Eb"));
    // "maj" is major, not minor.
    expect(keyFamily("Cmaj")).toBe(0);
    expect(keyFamily(null)).toBeNull();
    expect(keyFamily("Hello")).toBeNull();
  });
});
