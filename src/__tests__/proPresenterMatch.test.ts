import { describe, expect, it } from "vitest";

import type { ParsedSlide } from "@/lib/parseSong";
import { cueOf, placeOf, sameWords, type Playlist } from "@/lib/propresenter/match";

const slide = (type: string, number: number, lyrics: string) =>
  ({ section: { type, number }, lyrics, words: [] }) as unknown as ParsedSlide;
const blank = slide("verse", 1, "");

const chorus = [slide("chorus", 1, "Sing to the morning\nsing to the day"), slide("chorus", 1, "Lift up your voices\ncome what may")];
const items = [
  {
    kind: "song" as const,
    slides: [
      blank,
      slide("verse", 1, "Over the mountain the sun is rising\nlight on the valley below"),
      slide("verse", 1, "Every river is running homeward\nsinging wherever they go"),
      ...chorus,
      slide("verse", 2, "Under the starlight the fields are sleeping\nquiet the wind in the tree"),
      ...chorus,
    ],
  },
  { kind: "scripture" as const, slides: [slide("verse", 1, "In the beginning God created the heavens and the earth")] },
  {
    kind: "song" as const,
    slides: [
      blank,
      slide("verse", 1, "Amazing grace how sweet the sound\nthat saved a wretch like me"),
      slide("verse", 1, "I once was lost but now am found\nwas blind but now I see"),
    ],
  },
];
const start = { itemIdx: 0, slideIdx: 0 };

describe("placeOf", () => {
  it("finds a whole part shown on one slide, at its first slide", () => {
    const text = "OVER THE MOUNTAIN THE SUN IS RISING\rLIGHT ON THE VALLEY BELOW\rEVERY RIVER IS RUNNING HOMEWARD\rSINGING WHEREVER THEY GO";
    expect(placeOf(text, items, start)).toEqual({ itemIdx: 0, slideIdx: 1 });
  });

  it("finds one line of a part, on the slide it's on", () => {
    expect(placeOf("Every river is running homeward", items, start)).toEqual({ itemIdx: 0, slideIdx: 2 });
    expect(placeOf("I once was lost, but now I'm found", items, start)).toEqual({ itemIdx: 2, slideIdx: 2 });
  });

  it("takes the next time a part is sung, not the last", () => {
    expect(placeOf("Sing to the morning sing to the day", items, start)?.slideIdx).toBe(3);
    expect(placeOf("Sing to the morning sing to the day", items, { itemIdx: 0, slideIdx: 5 })?.slideIdx).toBe(6);
  });

  it("tells a repeat from the first time by what comes next", () => {
    const again = [{ kind: "song" as const, slides: [blank, slide("verse", 1, "Over the mountain the sun is rising"), slide("verse", 2, "Under the starlight the fields are sleeping"), slide("verse", 1, "Over the mountain the sun is rising")] }];
    const at = { itemIdx: 0, slideIdx: 2 };
    expect(placeOf("Over the mountain the sun is rising", again, at)?.slideIdx).toBe(3);
    expect(placeOf("Over the mountain the sun is rising", again, at, "Under the starlight the fields are sleeping")?.slideIdx).toBe(1);
  });

  it("stays in the part it's in, and can go back", () => {
    expect(placeOf("Lift up your voices come what may", items, { itemIdx: 0, slideIdx: 3 })?.slideIdx).toBe(4);
    expect(placeOf("Over the mountain the sun is rising", items, { itemIdx: 0, slideIdx: 7 })?.slideIdx).toBe(1);
  });

  it("leaves alone what isn't one of the songs", () => {
    for (const text of ["", "Welcome", "Coffee after the service in the hall", "In the beginning God created the heavens and the earth"]) {
      expect(placeOf(text, items, start)).toBeNull();
    }
  });
});

describe("cueOf", () => {
  const list = (items: string[][], at: Playlist["at"] = null): Playlist => ({
    id: "p",
    items: items.map((slides, index) => ({ index, slides })),
    at,
  });
  const v1 = "Over the mountain the sun is rising\nlight on the valley below";
  const v2 = "Every river is running homeward\nsinging wherever they go";
  const sing = "Sing to the morning\nsing to the day";

  it("finds the slide with our words, whole or as part of a longer one", () => {
    expect(cueOf(v2, list([["Welcome"], [v1, v2]]))).toMatchObject({ item: 1, slide: 1, text: v2 });
    expect(cueOf(v2, list([["Welcome"], [`${v1}\n${v2}`]]))).toMatchObject({ item: 1, slide: 0 });
  });

  it("takes the first of the smaller slides ProPresenter splits ours into", () => {
    expect(cueOf(v1, list([["light on the valley below", "Over the mountain the sun is rising"].reverse()]))).toMatchObject({ slide: 0 });
  });

  it("goes on to the next time a part is sung", () => {
    const order = [v1, sing, v2, sing];
    expect(cueOf(sing, list([order], [0, 0]))?.slide).toBe(1);
    expect(cueOf(sing, list([order], [0, 2]))?.slide).toBe(3);
    expect(cueOf(v1, list([order], [0, 2]))?.slide).toBe(0);
    // Back to the first time, not on to the repeat at the end.
    expect(cueOf(v1, list([[v1, sing, v2, v1]], [0, 2]))?.slide).toBe(3);
    expect(cueOf(v1, list([[v1, sing, v2, v1]], [0, 2]), sing)?.slide).toBe(0);
  });

  it("has nowhere to go for words it hasn't got", () => {
    expect(cueOf("Coffee after the service in the hall", list([[v1, v2]]))).toBeNull();
    expect(cueOf("", list([[v1, ""]]))).toBeNull();
  });

  it("knows the same words from either side", () => {
    expect(sameWords(v1, `${v1}\n${v2}`)).toBe(true);
    expect(sameWords(`${v1}\n${v2}`, v1)).toBe(true);
    expect(sameWords(v1, v2)).toBe(false);
    expect(sameWords("", v1)).toBe(false);
  });
});
