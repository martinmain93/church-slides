/** Which releases get a version of the help. */
import { describe, expect, it } from "vitest";

import { helpVersions } from "@/help/versions";

const tags = ["v0.5.6", "v0.6.0", "v0.6.10", "v0.6.9", "v0.7.0", "v0.7.1", "v0.10.0", "models-1", "v0.8.0-beta"];
const since06 = (tag: string) => tag !== "v0.5.6";

describe("help versions", () => {
  it("is only this version while no earlier release has articles", () => {
    expect(helpVersions("0.5.6", tags, since06)).toEqual([{ name: "0.5", tag: null }]);
    expect(helpVersions("0.6.0", tags, since06)).toEqual([{ name: "0.6", tag: null }]);
  });

  it("has one for each 0.x, from its last patch, newest first", () => {
    expect(helpVersions("0.10.0", tags, since06)).toEqual([
      { name: "0.10", tag: null },
      { name: "0.7", tag: "v0.7.1" },
      { name: "0.6", tag: "v0.6.10" },
    ]);
  });

  it("doesn't list a patch of this version twice", () => {
    expect(helpVersions("0.7.2", tags, since06).map((v) => v.name)).toEqual(["0.7", "0.6"]);
  });
});
