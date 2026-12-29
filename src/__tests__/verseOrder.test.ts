import { describe, expect, it } from "vitest";

import { formatSlideOrder, orderBlocks, parseTypedOrder, reorderBlocks, unknownOrderTags, type OverrideSlide } from "@/lib/slideSequence";

const BODY = "[Verse 1]\nOne\n\nTwo\n\n[Chorus]\nSing\n\n[Verse 2]\nThree\n\n[Pre-Chorus]\nRise\n";
const v = (number: number, lyrics: string): OverrideSlide => ({ section: { type: "verse", number }, lyrics });
const c = (lyrics: string): OverrideSlide => ({ section: { type: "chorus", number: 1 }, lyrics });
const copy = (s: OverrideSlide) => s;

describe("a verse order as typed", () => {
  it("takes the names the app shows as well as the short ones", () => {
    const short = formatSlideOrder(parseTypedOrder("V1, C, V2, P, C"));
    expect(formatSlideOrder(parseTypedOrder("Verse 1, Chorus, Verse 2, Pre-Chorus, Chorus"))).toBe(short);
    expect(formatSlideOrder(parseTypedOrder("verse 1 chorus verse 2 pre chorus chorus"))).toBe(short);
    expect(formatSlideOrder(parseTypedOrder("V1 C V2 P C"))).toBe(short);
  });

  it("names what isn't in the words as it was typed", () => {
    expect(unknownOrderTags("Verse 1, Bridge 2, Chorus", BODY)).toEqual(["Bridge 2"]);
  });
});

describe("a service's slides by section", () => {
  it("tells a section sung twice from one with two slides", () => {
    const slides = [v(1, "One"), v(1, "Two"), c("Sing"), c("Sing")];
    expect(orderBlocks(slides, BODY).map((b) => b.slides.length)).toEqual([2, 1, 1]);
  });

  it("keeps a split slide with its section, and words changed for this service", () => {
    const slides = [v(1, "One"), v(1, "Two, changed"), c("Sing"), c("again")];
    const blocks = orderBlocks(slides, BODY);
    expect(blocks).toHaveLength(2);
    const next = reorderBlocks(blocks, parseTypedOrder("C, V1, C, V2"), BODY, copy);
    expect(next.map((s) => s.lyrics)).toEqual(["Sing", "again", "One", "Two, changed", "Sing", "again", "Three"]);
  });
});
