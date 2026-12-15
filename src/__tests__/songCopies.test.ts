import { describe, expect, it } from "vitest";

import cases from "../../docs/server-protocol/song-copies-cases.json";
import { copyHints, firstWriter, titleWithHint } from "@/core/songCopies";

describe("telling copies of a song apart", () => {
  for (const c of cases.cases) {
    it(c.name, () => {
      expect(Object.fromEntries(copyHints(c.songs))).toEqual(c.hints);
    });
  }

  it("names the first writer and puts the hint in brackets", () => {
    expect(firstWriter("Ann Example and Ben Sample")).toBe("Ann Example");
    expect(firstWriter("  ")).toBeNull();
    expect(titleWithHint("Agnus Dei", "Holy, holy")).toBe("Agnus Dei (Holy, holy)");
    expect(titleWithHint("Agnus Dei", undefined)).toBe("Agnus Dei");
  });
});
