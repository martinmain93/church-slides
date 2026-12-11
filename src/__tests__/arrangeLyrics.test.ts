import fixtures from "../../data/fixtures/arrange_lyrics.json";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { arrangeLyrics, isSongPaste } from "@/lib/arrangeLyrics";
import { parseSong } from "@/lib/parseSong";
import { resolveSlideSequence } from "@/lib/slideSequence";

// Public-domain hymn lines and invented lines only.

const GRACE = [
  "Amazing grace how sweet the sound",
  "That saved a wretch like me",
  "I once was lost but now am found",
  "Was blind but now I see",
  "",
  "'Twas grace that taught my heart to fear",
  "And grace my fears relieved",
  "How precious did that grace appear",
  "The hour I first believed",
].join("\n");

const LANTERN = [
  "Morning light across the water",
  "Calls the boats in from the bay",
  "Every lantern on the harbour",
  "Burns until the break of day",
  "",
  "We will sing until the morning",
  "We will sing the whole night through",
  "We will sing until the morning",
  "Finds us singing still with you",
  "",
  "Evening wind along the headland",
  "Turns the grasses toward the sea",
  "Every window on the hillside",
  "Keeps a little light for me",
  "",
  "We will sing until the morning",
  "We will sing the whole night through",
  "We will sing until the morning",
  "Finds us singing still with you",
  "",
  "Hold the light and do not fear",
  "Dawn is nearer than it seems",
  "",
  "We will sing until the morning",
  "We will sing the whole night through",
  "We will sing until the morning",
  "Finds us singing still with you",
].join("\n");

describe("arrangeLyrics", () => {
  it("splits a hymn into two-line slides and numbers the verses", () => {
    const arranged = arrangeLyrics(GRACE);
    expect(arranged.changed).toBe(true);
    expect(arranged.slideOrder).toBe("");
    expect(arranged.body).toBe(
      [
        "[Verse 1]",
        "Amazing grace how sweet the sound",
        "That saved a wretch like me",
        "",
        "I once was lost but now am found",
        "Was blind but now I see",
        "",
        "[Verse 2]",
        "'Twas grace that taught my heart to fear",
        "And grace my fears relieved",
        "",
        "How precious did that grace appear",
        "The hour I first believed",
      ].join("\n"),
    );
  });

  it("groups couplets into verses when the metre repeats and the words do not", () => {
    const text = [
      "Amazing grace how sweet the sound",
      "That saved a wretch like me",
      "",
      "I once was lost but now am found",
      "Was blind but now I see",
      "",
      "'Twas grace that taught my heart to fear",
      "And grace my fears relieved",
      "",
      "How precious did that grace appear",
      "The hour I first believed",
    ].join("\n");
    const arranged = arrangeLyrics(text);
    expect(arranged.slideOrder).toBe("");
    expect(parseSong(arranged.body).section_order).toEqual([
      { type: "verse", number: 1 },
      { type: "verse", number: 2 },
    ]);
    expect(parseSong(arranged.body).slides).toHaveLength(4);
  });

  it("calls a one-off stanza a bridge when the line count matches but the metre does not", () => {
    const text = [
      "Morning light across the water",
      "Calls the boats in from the bay",
      "Every lantern on the harbour",
      "Burns until the break of day",
      "",
      "We will sing until the morning",
      "We will sing the whole night through",
      "",
      "Evening wind along the headland",
      "Turns the grasses toward the sea",
      "Every window on the hillside",
      "Keeps a little light for me",
      "",
      "We will sing until the morning",
      "We will sing the whole night through",
      "",
      "Stay",
      "Stay here",
      "Stay",
      "Stay near",
      "",
      "We will sing until the morning",
      "We will sing the whole night through",
    ].join("\n");
    const arranged = arrangeLyrics(text);
    expect(arranged.slideOrder).toBe("V1, C, V2, C, B, C");
    expect(parseSong(arranged.body).slides.find((s) => s.section.type === "bridge")!.lyrics).toContain("Stay here");
  });

  it("finds a repeated chorus and a bridge that does not share the verse metre", () => {
    const arranged = arrangeLyrics(LANTERN);
    expect(arranged.slideOrder).toBe("V1, C, V2, C, B, C");
    const slides = parseSong(arranged.body).slides;
    expect(slides.map((s) => `${s.section.type}:${s.section.number}`)).toEqual([
      "verse:1",
      "verse:1",
      "chorus:1",
      "chorus:1",
      "verse:2",
      "verse:2",
      "bridge:1",
    ]);
    expect(slides[2]!.lyrics).toBe("We will sing until the morning\nWe will sing the whole night through");
    expect(slides[6]!.lyrics).toBe("Hold the light and do not fear\nDawn is nearer than it seems");
    const played = resolveSlideSequence(arranged.body, arranged.slideOrder);
    expect(played.filter((s) => s.section.type === "chorus")).toHaveLength(6);
    expect(played).toHaveLength(11);
  });

  it("finds the same chorus when the paste has no blank lines", () => {
    const flat = LANTERN.replace(/\n\n/g, "\n");
    const arranged = arrangeLyrics(flat);
    expect(arranged.slideOrder).toBe("V1, C, V2, C, B, C");
    expect(parseSong(arranged.body).slides.map((s) => s.section.type)).toEqual([
      "verse",
      "verse",
      "chorus",
      "chorus",
      "verse",
      "verse",
      "bridge",
    ]);
  });

  it("trusts Verse and Chorus labels, and writes a repeated chorus once", () => {
    const chorus = [
      "We will sing until the morning",
      "We will sing the whole night through",
      "We will sing until the morning",
      "Finds us singing still with you",
    ].join("\n");
    const labeled = LANTERN.replace("Morning light across the water", "Verse 1\nMorning light across the water")
      .replaceAll(chorus, `Chorus\n${chorus}`)
      .replace("Evening wind along the headland", "Verse 2\nEvening wind along the headland")
      .replace("Hold the light and do not fear", "Bridge\nHold the light and do not fear");
    const arranged = arrangeLyrics(labeled);
    expect(arranged.slideOrder).toBe("V1, C, V2, C, B, C");
    expect(arranged.body).not.toMatch(/Chorus[\s\S]*Chorus/);
    expect(parseSong(arranged.body).section_order.map((s) => s.type)).toEqual(["verse", "chorus", "verse", "bridge"]);
  });

  it("peels a repeated couplet at the end of every verse into a chorus", () => {
    const text = [
      "The boats go out before the sun",
      "The nets are on the foam",
      "And every light along the quay",
      "Is calling someone home",
      "Bring them home, the water knows",
      "Bring them home again",
      "",
      "The evening wind is in the sails",
      "The harbour bells are slow",
      "The hillside keeps a little light",
      "To mark the way we've known",
      "Bring them home, the water knows",
      "Bring them home again",
    ].join("\n");
    const arranged = arrangeLyrics(text);
    expect(arranged.slideOrder).toBe("V1, C, V2, C");
    const slides = parseSong(arranged.body).slides;
    expect(slides.map((s) => s.section.type)).toEqual(["verse", "verse", "chorus", "verse", "verse"]);
    expect(slides[2]!.lyrics).toBe("Bring them home, the water knows\nBring them home again");
    expect(slides[0]!.lyrics).not.toContain("Bring them home");
  });

  it("leaves a single repeated last line inside each verse", () => {
    const text = [
      "Hear our prayer in the morning",
      "Hear our prayer at noon",
      "Hear our prayer in the evening",
      "Lord, answer soon",
      "",
      "Hear our prayer when we wander",
      "Hear our prayer when we stay",
      "Hear our prayer when we falter",
      "Lord, answer soon",
    ].join("\n");
    const arranged = arrangeLyrics(text);
    expect(arranged.slideOrder).toBe("");
    expect(arranged.body).not.toContain("[Chorus]");
    expect(arranged.body).toContain("Lord, answer soon");
    expect(parseSong(arranged.body).slides.filter((s) => s.section.type === "verse")).toHaveLength(4);
  });

  it("names a repeated line before the chorus as a pre-chorus", () => {
    const text = [
      "Morning light across the water",
      "Calls the boats in from the bay",
      "Every lantern on the harbour",
      "Burns until the break of day",
      "",
      "Lift your voice, the water hears",
      "",
      "We will sing until the morning",
      "We will sing the whole night through",
      "",
      "Evening wind along the headland",
      "Turns the grasses toward the sea",
      "Every window on the hillside",
      "Keeps a little light for me",
      "",
      "Lift your voice, the water hears",
      "",
      "We will sing until the morning",
      "We will sing the whole night through",
    ].join("\n");
    const arranged = arrangeLyrics(text);
    expect(arranged.slideOrder).toBe("V1, P, C, V2, P, C");
    expect(parseSong(arranged.body).section_order.map((s) => s.type)).toEqual(["verse", "pre-chorus", "chorus", "verse"]);
  });

  it("splits a long line at the sentence and still sees two verses", () => {
    const text = [
      "Amazing grace, how sweet the sound that saved a wretch like me. I once was lost, but now am found, was blind, but now I see.",
      "",
      "'Twas grace that taught my heart to fear, and grace my fears relieved. How precious did that grace appear the hour I first believed.",
    ].join("\n");
    const arranged = arrangeLyrics(text);
    expect(arranged.slideOrder).toBe("");
    const slides = parseSong(arranged.body).slides;
    expect(slides.map((s) => s.section.type)).toEqual(["verse", "verse"]);
    expect(slides[0]!.lyrics.split("\n")[0]).toBe("Amazing grace, how sweet the sound that saved a wretch like me.");
    expect(slides[1]!.lyrics).toContain("How precious did that grace appear");
  });

  it("keeps a short three-line chorus on one slide", () => {
    const text = ["Chorus", "Holy, holy, holy", "Lord God almighty", "Early in the morning", "", "Verse 2", "The darkness falls away", "The lamps are burning low"].join("\n");
    const arranged = arrangeLyrics(text);
    const slides = parseSong(arranged.body).slides;
    expect(slides[0]!.section.type).toBe("chorus");
    expect(slides[0]!.lyrics.split("\n")).toHaveLength(3);
  });

  it("does not take a lyric that merely starts with a section word for a label", () => {
    const text = [
      "Chorus of angels, sing the morning in",
      "Over the water, where the lanterns glow",
      "Bridge of starlight, carry every hymn",
      "Back to the harbour, where the boats let go",
    ].join("\n");
    const arranged = arrangeLyrics(text);
    expect(arranged.body.startsWith("[Verse 1]")).toBe(true);
    expect(arranged.body).toContain("Chorus of angels, sing the morning in");
    expect(arranged.body).not.toContain("[Chorus]");
  });

  it("leaves a song that is already in short slides as it was pasted", () => {
    const text = "[verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me\n\nI once was lost but now am found\nWas blind but now I see\n";
    expect(arrangeLyrics(text)).toEqual({ body: text, slideOrder: "", changed: false });
  });

  it("splits a labeled verse that was pasted as one long slide", () => {
    const text = [
      "[Verse 1]",
      "Amazing grace how sweet the sound",
      "That saved a wretch like me",
      "I once was lost but now am found",
      "Was blind but now I see",
    ].join("\n");
    const slides = parseSong(arrangeLyrics(text).body).slides;
    expect(slides).toHaveLength(2);
    expect(slides[0]!.lyrics).toBe("Amazing grace how sweet the sound\nThat saved a wretch like me");
  });

  it("leaves a chord chart for the chord reader", () => {
    const chart = "[Verse 1]\nG        C        G\nAmazing grace how sweet the sound\n      D\nThat saved a wretch like me\n";
    expect(arrangeLyrics(chart).changed).toBe(false);
    expect(arrangeLyrics(chart).body).toBe(chart);
    const inline = "Amazing [G]grace how [C]sweet the sound\nThat saved a [D]wretch like me\nI once was lost but now am found\nWas blind but now I see\n";
    expect(arrangeLyrics(inline).changed).toBe(false);
  });

  it("drops a copyright footer and a leading Lyrics label", () => {
    const text = ["Lyrics", "Amazing grace how sweet the sound", "That saved a wretch like me", "I once was lost but now am found", "Was blind but now I see", "", "CCLI Song # 123"].join("\n");
    const arranged = arrangeLyrics(text);
    expect(arranged.body).not.toMatch(/CCLI|Lyrics/);
    expect(arranged.body).toContain("[Verse 1]");
  });

  it("reads a slash-separated line as separate lyric lines", () => {
    const text = "Morning light across the water / Calls the boats in from the bay / Every lantern on the harbour / Burns until the break of day";
    const slides = parseSong(arrangeLyrics(text).body).slides;
    expect(slides).toHaveLength(2);
    expect(slides[0]!.lyrics).toBe("Morning light across the water\nCalls the boats in from the bay");
  });

  it("reads V1 and C: as section labels", () => {
    const text = [
      "V1",
      "Amazing grace how sweet the sound",
      "That saved a wretch like me",
      "",
      "C:",
      "Was blind but now I see",
      "I once was lost but now am found",
    ].join("\n");
    const arranged = arrangeLyrics(text);
    expect(parseSong(arranged.body).section_order.map((s) => s.type)).toEqual(["verse", "chorus"]);
  });

  it("numbers plain verse markers", () => {
    const text = ["1.", "Amazing grace how sweet the sound", "That saved a wretch like me", "", "2.", "'Twas grace that taught my heart to fear", "And grace my fears relieved"].join("\n");
    const arranged = arrangeLyrics(text);
    expect(arranged.slideOrder).toBe("");
    expect(parseSong(arranged.body).section_order).toEqual([
      { type: "verse", number: 1 },
      { type: "verse", number: 2 },
    ]);
  });
});

describe("shared fixtures", () => {
  it("matches the fixtures the phone runs", () => {
    for (const c of fixtures) {
      expect(arrangeLyrics(c.input), c.name).toEqual({
        body: c.body,
        slideOrder: c.slideOrder,
        changed: c.changed,
      });
    }
  });

  it("writes the phone's copy of these cases when asked", () => {
    if (!process.env.WRITE_ARRANGE_FIXTURES) return;
    const chorus = [
      "We will sing until the morning",
      "We will sing the whole night through",
      "We will sing until the morning",
      "Finds us singing still with you",
    ].join("\n");
    const cases: { name: string; input: string }[] = [
      { name: "hymn verses", input: GRACE },
      { name: "repeated chorus and bridge", input: LANTERN },
      { name: "no blank lines", input: LANTERN.replace(/\n\n/g, "\n") },
      {
        name: "labels",
        input: LANTERN.replace("Morning light across the water", "Verse 1\nMorning light across the water")
          .replaceAll(chorus, `Chorus\n${chorus}`)
          .replace("Evening wind along the headland", "Verse 2\nEvening wind along the headland")
          .replace("Hold the light and do not fear", "Bridge\nHold the light and do not fear"),
      },
      {
        name: "already slides",
        input: "[verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me\n\nI once was lost but now am found\nWas blind but now I see\n",
      },
      {
        name: "chord chart",
        input: "[Verse 1]\nG        C        G\nAmazing grace how sweet the sound\n      D\nThat saved a wretch like me\n",
      },
      {
        name: "refrain",
        input: [
          "The boats go out before the sun",
          "The nets are on the foam",
          "And every light along the quay",
          "Is calling someone home",
          "Bring them home, the water knows",
          "Bring them home again",
          "",
          "The evening wind is in the sails",
          "The harbour bells are slow",
          "The hillside keeps a little light",
          "To mark the way we've known",
          "Bring them home, the water knows",
          "Bring them home again",
        ].join("\n"),
      },
      {
        name: "pre-chorus",
        input: [
          "Morning light across the water",
          "Calls the boats in from the bay",
          "Every lantern on the harbour",
          "Burns until the break of day",
          "",
          "Lift your voice, the water hears",
          "",
          "We will sing until the morning",
          "We will sing the whole night through",
          "",
          "Evening wind along the headland",
          "Turns the grasses toward the sea",
          "Every window on the hillside",
          "Keeps a little light for me",
          "",
          "Lift your voice, the water hears",
          "",
          "We will sing until the morning",
          "We will sing the whole night through",
        ].join("\n"),
      },
      { name: "two lines", input: "Hello there\nmy friend" },
      { name: "empty", input: "   \n" },
      {
        name: "a copyright footer",
        input: "Verse 1\nO come let us sing a song\nOf light that fills the morning\n\nVerse 2\nWe walk along the river side\nAnd hear the water calling\n\nCCLI Song # 22025\n© Words: Public Domain",
      },
      {
        name: "a repeat mark after a letter that lowercases longer",
        input: "Nakarat İ ×2\nSing out the light\nSing out the morning\nSing out the day\nAnd all will be well",
      },
    ];
    const out = cases.map((c) => ({ name: c.name, input: c.input, ...arrangeLyrics(c.input) }));
    const dir = dirname(fileURLToPath(import.meta.url));
    writeFileSync(join(dir, "../../data/fixtures/arrange_lyrics.json"), `${JSON.stringify(out, null, 2)}\n`);
  });
});

describe("isSongPaste", () => {
  it("is a song once there are four lines, or two labels", () => {
    expect(isSongPaste("one\ntwo")).toBe(false);
    expect(isSongPaste("one\ntwo\nthree")).toBe(false);
    expect(isSongPaste("one\ntwo\nthree\nfour")).toBe(true);
    expect(isSongPaste("Chorus\nHoly holy\n\nVerse 2\nAmen")).toBe(true);
  });
});
