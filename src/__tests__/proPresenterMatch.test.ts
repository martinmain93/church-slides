import { describe, expect, it } from "vitest";

import type { ParsedSlide } from "@/lib/parseSong";
import { placeOf } from "@/lib/propresenter/match";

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
