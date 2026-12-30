import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BandChartView, type BandChartProps } from "@/components/band/BandChartView";
import type { BandSong } from "@/lib/band/protocol";
import { fitParts, packParts, pageOf, stillSong, type PartSize } from "@/lib/band/stillChart";
import type { ChordChart } from "@/lib/chords/chart";
import { slideInView } from "@/lib/practice/useGlide";
import type { ParsedSection, SectionType } from "@/lib/parseSong";

// Invented and public-domain words only (AGENTS.md).
const sec = (type: SectionType, number = 1): ParsedSection => ({ type, number });
const BLANK = { section: { type: "other", number: 0 } as ParsedSection, lyrics: "" };
const V1 = [{ section: sec("verse"), lyrics: "Morning on the river" }, { section: sec("verse"), lyrics: "Evening on the hill" }];
const V2 = [{ section: sec("verse", 2), lyrics: "Winter in the valley" }];
const C = [{ section: sec("chorus"), lyrics: "Sing it over" }, { section: sec("chorus"), lyrics: "Sing it out" }];

const line = (text: string, ...chords: [number, string][]) => ({ text, chords: chords.map(([pos, chord]) => ({ pos, chord })) });
const chart = (...sections: [string, ReturnType<typeof line>[]][]): ChordChart => ({ version: 1, key: "G", sections: sections.map(([label, lines]) => ({ label, stanzas: [lines] })) }) as unknown as ChordChart;
const names = (s: ReturnType<typeof stillSong>) => s.order.map((p) => s.parts[p]!.short).join(" ");

describe("a song's parts", () => {
  it("writes a part sung again once, and keeps the order", () => {
    const s = stillSong({ slides: [BLANK, ...V1, ...C, ...V2, ...C], chart: null }, true);
    expect(s.parts.map((p) => p.label)).toEqual(["Verse 1", "Chorus", "Verse 2"]);
    expect(names(s)).toBe("V1 C V2 C");
    expect(s.slides).toEqual([null, { at: 0, line: 0 }, { at: 0, line: 1 }, { at: 1, line: 0 }, { at: 1, line: 1 }, { at: 2, line: 0 }, { at: 3, line: 0 }, { at: 3, line: 1 }]);
  });

  it("tells a chorus sung twice in a row from one long one", () => {
    expect(names(stillSong({ slides: [...V1, ...C, ...C], chart: null }, true))).toBe("V1 C C");
    // One slide long, and sung on its own elsewhere.
    const one = [C[0]!];
    expect(names(stillSong({ slides: [...one, ...V2, ...one, ...one], chart: null }, true))).toBe("C V2 C C");
    // Written with its line twice.
    const s = stillSong({ slides: [...V1, C[0]!, C[0]!], chart: null }, true);
    expect(names(s)).toBe("V1 C");
    expect(s.parts[1]!.lines).toHaveLength(2);
  });

  it("marks a part that's sung differently as its own", () => {
    const s = stillSong({ slides: [...C, ...V2, C[0]!, { ...C[1]!, lyrics: "Sing it home" }], chart: null }, true);
    expect(names(s)).toBe("C V2 C*");
    expect(s.parts.map((p) => p.label)).toEqual(["Chorus", "Verse 2", "Chorus*"]);
  });

  it("gives the intro and turnarounds their place, and drops them without chords", () => {
    const c = chart(["Intro", [line("", [0, "G"], [1, "D"])]], ["Verse 1", [line("Morning on the river", [0, "G"]), line("Evening on the hill", [0, "C"])]], ["Turnaround", [line("", [0, "Em"])]], ["Chorus", [line("Sing it over", [0, "D"]), line("Sing it out", [0, "G"])]]);
    const s = stillSong({ slides: [BLANK, ...V1, ...C], chart: c }, true);
    expect(names(s)).toBe("Intro V1 Turn C");
    expect(s.slides[0]).toEqual({ at: 0, line: 0 });
    expect(names(stillSong({ slides: [BLANK, ...V1, ...C], chart: c }, false))).toBe("V1 C");
  });

  it("isn't fooled by two lines alike into a second chorus", () => {
    const twice = [{ section: sec("chorus"), lyrics: "This is my story this is my song" }, { section: sec("chorus"), lyrics: "This is my story, this is my song" }];
    const text = "This is my story this is my song";
    const c = chart(["Chorus", [line(text, [0, "D"]), line(text, [0, "Em"])]], ["Verse 2", [line("Winter in the valley", [0, "G"])]]);
    const s = stillSong({ slides: [...twice, ...V2, ...twice], chart: c }, true);
    expect(names(s)).toBe("C V2 C");
    expect(s.parts[0]!.lines.map((l) => l.chords[0]!.chord)).toEqual(["D", "Em"]);
  });

  it("keeps a last chorus the chart writes out with other chords", () => {
    const c = chart(["Chorus", [line("Sing it over", [0, "D"]), line("Sing it out", [0, "G"])]], ["Verse 2", [line("Winter in the valley", [0, "G"])]], ["Chorus", [line("Sing it over", [0, "Bm"]), line("Sing it out", [0, "G"])]]);
    expect(names(stillSong({ slides: [...C, ...V2, ...C], chart: c }, true))).toBe("C V2 C*");
  });
});

describe("songs that aren't written tidily", () => {
  it("marks slide by slide when none is named", () => {
    const slides = ["One line", "Another", "One line"].map((lyrics) => ({ section: sec("other"), lyrics }));
    const s = stillSong({ slides: [BLANK, ...slides], chart: null }, true);
    expect(s.named).toBe(false);
    expect(s.parts.map((p) => p.label)).toEqual(["", "", ""]);
    expect(s.slides.map((x) => x?.at ?? null)).toEqual([null, 0, 1, 2]);
  });

  it("keeps chords written under a chorus's words in the chorus", () => {
    const c = chart(["Verse 1", [line("Morning on the river", [0, "G"]), line("Evening on the hill", [0, "C"])]], ["Chorus", [line("Sing it over", [0, "D"]), line("Sing it out", [0, "G"]), line("", [0, "C"], [1, "D"])]], ["Verse 2", [line("", [0, "Em"]), line("Winter in the valley", [0, "G"])]]);
    const s = stillSong({ slides: [BLANK, ...V1, ...C, ...V2, ...C], chart: c }, true);
    expect(new Set(names(s).split(" "))).toEqual(new Set(["V1", "C", "Inst", "V2"]));
    expect(s.parts.find((p) => p.short === "C")!.lines).toHaveLength(3);
    expect(s.parts.filter((p) => p.label.startsWith("Chorus"))).toHaveLength(1);
  });

  it("works where a browser has no Array.at (iOS 14)", () => {
    const at = Array.prototype.at;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (Array.prototype as any).at;
    try {
      const c = chart(["Verse 1", [line("Morning on the river", [0, "G"]), line("Evening on the hill", [0, "C"])]]);
      const slides = [BLANK, V1[0]!, { ...V1[1]!, lyrics: "Evening upon the hill again" }];
      expect(names(stillSong({ slides, chart: c }, true))).toBe("V1");
      expect(packParts([part(3), part(3)], 50, 2, 5)).toHaveLength(1);
    } finally {
      // eslint-disable-next-line no-extend-native
      Array.prototype.at = at;
    }
  });
});

const part = (n: number, h = 10): PartSize => ({ head: 10, lines: Array.from({ length: n }, () => h) });

describe("filling the columns", () => {
  it("moves a part that doesn't fit to the next column, whole", () => {
    const pages = packParts([part(3), part(3), part(3)], 100, 2, 5);
    expect(pages.map((p) => p.map((c) => c.map((x) => x.part)))).toEqual([[[0, 1], [2]]]);
  });

  it("turns a page when the columns are full", () => {
    const pages = packParts([part(8), part(8), part(8)], 100, 2, 5);
    expect(pages).toHaveLength(2);
    expect(pageOf(pages, { part: 2, line: 4 })).toBe(1);
  });

  it("splits only a part no column could hold, losing no line", () => {
    const pages = packParts([part(2), part(25)], 100, 2, 5);
    const pieces = pages.flat().flat().filter((p) => p.part === 1);
    expect(pieces.map((p) => [p.from, p.to])).toEqual([[0, 9], [9, 18], [18, 25]]);
    expect(pageOf(pages, { part: 1, line: 20 })).toBe(1);
  });

  // Text of one height per line, a line broken when it's wider than the column.
  const fit = (lines: number[], opts: Partial<Parameters<typeof fitParts>[0]> = {}) =>
    fitParts({
      width: 1140, height: 680, smallest: 18, largest: 28, natural: lines.map(() => 18), ...opts,
      measure: (w, size) => lines.map((n) => ({ head: size, lines: Array.from({ length: n }, () => size * 2.5 * Math.ceil((18 * size) / w)) })),
    });

  it("uses the largest text for a short song, and one page if that's possible", () => {
    expect(fit([2, 2])).toMatchObject({ size: 28 });
    const long = fit([4, 4, 4, 4, 4, 4]);
    expect(long.pages).toHaveLength(1);
    expect(long.size).toBeGreaterThanOrEqual(18);
    expect(long.columns).toBeGreaterThan(1);
  });

  it("never goes below the smallest: it turns by the page", () => {
    const huge = fit(Array.from({ length: 20 }, () => 6));
    expect(huge.pages.length).toBeGreaterThan(1);
    expect(huge.size).toBeGreaterThanOrEqual(18);
  });
});

describe("on a tablet", () => {
  const song = (id: string, slides: BandSong["slides"]): BandSong => ({ itemId: id, songId: id, title: `Song ${id}`, author: null, slides, chart: null, transpose: 0 });
  const songs = [song("a", [BLANK, ...V1, ...C, ...V2, ...C]), song("b", V2), song("c", C)];
  const show = (p: Partial<BandChartProps>) => <BandChartView songs={songs} songIdx={0} prefsKey="t" {...p} />;
  const singing = () => document.querySelector("section[data-singing]")?.getAttribute("aria-label") ?? null;
  const at = () => [...screen.getByTestId("chart-order").children].findIndex((e) => e.hasAttribute("aria-current"));
  const title = () => screen.getByRole("heading", { level: 1 }).textContent;
  const controls = () => screen.getByTestId("chart-controls").hasAttribute("data-shown");

  beforeEach(() => {
    vi.useFakeTimers();
    window.matchMedia = ((q: string) => ({ matches: q.includes("min-width: 700px"), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    localStorage.clear();
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it("marks the part being sung, and which time through it is", () => {
    const { rerender } = render(show({ slideIdx: 3 }));
    expect([singing(), at()]).toEqual(["Chorus", 1]);
    rerender(show({ slideIdx: 7 }));
    expect([singing(), at()]).toEqual(["Chorus", 3]);
  });

  it("leaves the leader's screen to tap slides on", () => {
    Element.prototype.scrollIntoView ??= () => undefined;
    render(show({ slideIdx: 1, leader: true, onPickSlide: vi.fn() }));
    expect(screen.queryByTestId("still-chart")).toBeNull();
  });

  it("goes to the next song at the edge, and comes back when the service moves on", () => {
    const { rerender } = render(show({ slideIdx: 1 }));
    fireEvent.click(screen.getByTestId("turn-right"));
    expect([title(), singing()]).toEqual(["Song b", null]);
    // The same part's next slide: still reading ahead.
    rerender(show({ slideIdx: 2 }));
    expect(title()).toBe("Song b");
    rerender(show({ slideIdx: 3 }));
    expect([title(), singing()]).toEqual(["Song a", "Chorus"]);
  });

  const swipe = (on: Element, from: number, to: number) => {
    const at = (x: number) => ({ clientX: x, clientY: 300, target: on });
    fireEvent.touchStart(on, { touches: [at(from)], changedTouches: [at(from)] });
    fireEvent.touchEnd(on, { touches: [], changedTouches: [at(to)] });
  };

  it("swipes to the next song and back, from the page's edge too, but not from the controls", () => {
    render(show({ slideIdx: 1 }));
    swipe(screen.getByRole("main"), 500, 300);
    expect(title()).toBe("Song b");
    swipe(screen.getByTestId("turn-left"), 300, 500);
    expect(title()).toBe("Song a");
    swipe(screen.getByTestId("turn-left"), 300, 500);
    expect(title()).toBe("Song a"); // the first
    swipe(screen.getByLabelText("Display settings"), 500, 300);
    expect(title()).toBe("Song a");
  });

  it("sizes the text with two fingers, and remembers it", () => {
    render(show({ slideIdx: 1 }));
    const on = screen.getByRole("main");
    const at = (a: number, b: number) => ({ touches: [a, b].map((x) => ({ clientX: x, clientY: 300, target: on })) });
    fireEvent.touchStart(on, at(400, 500));
    fireEvent.touchMove(on, at(400, 440));
    expect(JSON.parse(localStorage.getItem("t")!).scale).toBeLessThan(1);
  });

  it("makes a short song's text one step larger, not twice the size for every song", () => {
    render(show({ slideIdx: 1 }));
    fireEvent.click(screen.getByLabelText("Display settings"));
    fireEvent.click(screen.getByLabelText("Larger text"));
    expect(JSON.parse(localStorage.getItem("t")!).scale).toBe(1.1);
  });

  it("doesn't clip the key's menu, which hangs below the controls", () => {
    render(show({ slideIdx: 1 }));
    expect(screen.getByTestId("chart-controls").className).not.toMatch(/overflow/);
  });

  it("offers the way back to the song being sung", () => {
    render(show({ slideIdx: 1 }));
    fireEvent.click(screen.getByTestId("turn-right"));
    fireEvent.click(screen.getByText("Back to Song a"));
    expect(title()).toBe("Song a");
    expect(screen.queryByTestId("go-back")).toBeNull();
  });

  it("turns with a pedal's keys, even after a control was tapped", () => {
    render(show({ slideIdx: 1 }));
    screen.getByLabelText("Display settings").focus();
    fireEvent.keyDown(document.activeElement!, { key: "PageDown" });
    expect(title()).toBe("Song b");
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(title()).toBe("Song a");
  });

  it("hides the controls by themselves, brings them back on a tap, and keeps open settings", () => {
    render(show({ slideIdx: 1 }));
    expect(controls()).toBe(true);
    act(() => void vi.advanceTimersByTime(5_000));
    expect(controls()).toBe(false);
    fireEvent.click(screen.getByRole("main"));
    expect(controls()).toBe(true);
    fireEvent.click(screen.getByLabelText("Display settings"));
    act(() => void vi.advanceTimersByTime(20_000));
    expect(controls()).toBe(true);
  });

  it("practising: Listen marks the part, and stops when no words are heard", () => {
    const track = { itemIdx: 0, word: 9, rateWps: 0, correction: 0, settleSeconds: 0, limit: 14, jump: false, receivedAtMs: Date.now() };
    const glide = { track, following: true, words: true, onHand: vi.fn(), onReached: vi.fn() };
    const { rerender } = render(show({ glide }));
    expect(singing()).toBe("Chorus");
    rerender(show({ glide: { ...glide, words: false } }));
    expect(singing()).toBeNull();
    expect(slideInView()).toBe(0);
  });

  it("practising: a word taken back doesn't take the mark back, singing it again does", () => {
    const track = (word: number) => ({ itemIdx: 0, word, rateWps: 0, correction: 0, settleSeconds: 0, limit: word + 9, jump: false, receivedAtMs: Date.now() });
    const glide = (word: number) => ({ track: track(word), following: true, words: true, onHand: vi.fn(), onReached: vi.fn() });
    const { rerender } = render(show({ glide: glide(8) }));
    expect(singing()).toBe("Chorus");
    rerender(show({ glide: glide(7) }));
    act(() => void vi.advanceTimersByTime(500));
    expect(singing()).toBe("Chorus");
    act(() => void vi.advanceTimersByTime(700));
    expect(singing()).toBe("Verse 1");
  });

  it("practising: after turning by hand, Follow goes back, and the controls stay away", () => {
    const onFollow = vi.fn();
    const track = { itemIdx: 0, word: 1, rateWps: 0, correction: 0, settleSeconds: 0, limit: 9, jump: false, receivedAtMs: Date.now() };
    render(show({ glide: { track, following: false, words: false, onHand: vi.fn(), onReached: vi.fn(), onFollow } }));
    act(() => void vi.advanceTimersByTime(5_000));
    expect(controls()).toBe(false);
    fireEvent.click(screen.getByText("Follow"));
    expect(onFollow).toHaveBeenCalled();
  });

  it("practising: says the service is live with the controls gone", () => {
    render(show({ banner: <p>Live now</p> }));
    expect(screen.getByTestId("chart-controls")).not.toContainElement(screen.getByText("Live now"));
  });

  it("practising: the edge opens the next song of the service", () => {
    const onGo = vi.fn();
    render(show({ strip: { onGo } }));
    fireEvent.click(screen.getByTestId("turn-right"));
    expect(onGo).toHaveBeenCalledWith("b");
  });
});
