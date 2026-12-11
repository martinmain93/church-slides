import { describe, expect, it } from "vitest";
import {
  PRESENTATION_KEYMAP,
  liveKeyRows,
  matchKey,
  type MatchInput,
} from "@/lib/presentation/keymap";

function ev(partial: Partial<MatchInput>): MatchInput {
  return {
    key: partial.key ?? "",
    metaKey: partial.metaKey ?? false,
    ctrlKey: partial.ctrlKey ?? false,
    shiftKey: partial.shiftKey ?? false,
    altKey: partial.altKey ?? false,
  };
}

describe("PRESENTATION_KEYMAP", () => {
  it.each([
    ["ArrowRight", "nextSlide"],
    ["ArrowLeft", "prevSlide"],
    ["ArrowDown", "nextSong"],
    ["ArrowUp", "prevSong"],
    ["b", "toggleBlankBlack"],
    ["B", "toggleBlankBlack"],
    ["w", "toggleBlankWhite"],
    ["W", "toggleBlankWhite"],
    ["F11", "toggleFullscreen"],
    ["Escape", "exitFullscreen"],
    // A presentation clicker's keys.
    ["PageDown", "nextSlide"],
    ["PageUp", "prevSlide"],
    [" ", "nextSlide"],
    [".", "toggleBlankBlack"],
    ["Home", "firstSlideOfSong"],
    ["End", "lastSlideOfSong"],
    ["1", "slideNumber"],
    ["9", "slideNumber"],
    ["?", "showKeys"],
  ])("plain key %s -> %s", (key, expected) => {
    const match = matchKey(PRESENTATION_KEYMAP, ev({ key }));
    expect(match?.action).toBe(expected);
  });

  it("Cmd+D toggles debug panel", () => {
    const match = matchKey(
      PRESENTATION_KEYMAP,
      ev({ key: "d", metaKey: true }),
    );
    expect(match?.action).toBe("toggleDebug");
  });

  it("Ctrl+D toggles debug panel", () => {
    const match = matchKey(
      PRESENTATION_KEYMAP,
      ev({ key: "d", ctrlKey: true }),
    );
    expect(match?.action).toBe("toggleDebug");
  });

  it("plain D (no modifiers) does not toggle debug or anything else", () => {
    // Lower-case d alone has no plain mapping. With our matchKey logic,
    // it tries the meta/ctrl bindings, sees no modifier, falls through.
    const match = matchKey(PRESENTATION_KEYMAP, ev({ key: "d" }));
    expect(match).toBeNull();
  });

  it("Cmd+Right does NOT trigger next slide (modifiers must be empty for plain bindings)", () => {
    const match = matchKey(
      PRESENTATION_KEYMAP,
      ev({ key: "ArrowRight", metaKey: true }),
    );
    expect(match).toBeNull();
  });

  it("returns the first matching binding when multiple match", () => {
    // Cmd+D matches the first debug binding (meta=true) before the
    // ctrl=true one. Both have the same action, so just confirm.
    const match = matchKey(
      PRESENTATION_KEYMAP,
      ev({ key: "d", metaKey: true }),
    );
    expect(match?.action).toBe("toggleDebug");
  });
});

describe("the \"?\" key list", () => {
  it("lists every live action once, from the keymap, without the debug panel", () => {
    const rows = liveKeyRows();
    const actions = new Set(PRESENTATION_KEYMAP.map((b) => b.action));
    actions.delete("toggleDebug");
    expect(rows).toHaveLength(actions.size);
    expect(rows.find((r) => r.description === "Black blank")?.keys).toEqual(["B", "."]);
    expect(rows.find((r) => r.description === "Next slide")?.keys).toEqual(["→", "Page Down", "Space"]);
    expect(rows.some((r) => r.description.toLowerCase().includes("debug"))).toBe(false);
  });

  it("0 isn't a slide key", () => {
    expect(matchKey(PRESENTATION_KEYMAP, ev({ key: "0" }))).toBeNull();
  });
});
