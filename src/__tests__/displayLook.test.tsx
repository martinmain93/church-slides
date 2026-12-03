import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { SlideStage } from "@/components/presentation/SlideStage";
import {
  DEFAULT_LOOK,
  DisplayLookContext,
  loadDisplayLook,
  normalizeLook,
  faceStyle,
  resolveFont,
  saveDisplayLook,
  scaledClamp,
  sizeScale,
  letterGap,
  lineHeight,
  wordGap,
} from "@/lib/displayLook";
import type { ParsedSlide } from "@/lib/parseSong";
import { DisplayLookDialog } from "@/components/presentation/DisplayLookDialog";

const slide: ParsedSlide = {
  id: "s",
  section: { type: "verse", number: 1 },
  order_in_song: 0,
  order_in_section: 0,
  lyrics: "Line one\nLine two",
  words: ["Line", "one", "Line", "two"],
};

describe("displayLook", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to white on black in the app's sans", () => {
    expect(loadDisplayLook()).toEqual(DEFAULT_LOOK);
    expect(DEFAULT_LOOK.theme).toBe("dark");
    expect(resolveFont(DEFAULT_LOOK)).toBe("sans");
  });

  it("persists across loads and survives junk", () => {
    const look = {
      theme: "gradient",
      font: "oswald",
      size: 0.4,
      weight: -1,
      caps: true,
      fit: true,
      lineSpacing: 0.5,
      wordSpacing: -0.2,
      tone: 0.6,
    } as const;
    saveDisplayLook(look);
    expect(loadDisplayLook()).toEqual(look);
    localStorage.setItem("auto-presenter.display-look", "{not json");
    expect(loadDisplayLook()).toEqual(DEFAULT_LOOK);
    expect(normalizeLook({ theme: "neon", size: 5 })).toEqual({ ...DEFAULT_LOOK, size: 1 });
    expect(normalizeLook(undefined)).toEqual(DEFAULT_LOOK);
    // A look saved before caps and spacing existed reads as the old look.
    expect(normalizeLook({ theme: "light", caps: "yes", lineSpacing: "huge" })).toEqual({
      ...DEFAULT_LOOK,
      theme: "light",
    });
  });

  it("spaces from just touching to a line and a half apart", () => {
    // Tight: mixed-case lines meet at ~0.95, capitals (no ascenders or
    // descenders) at about cap height; words lose their whole space.
    expect(lineHeight({ lineSpacing: -1, caps: false })).toBe(0.95);
    expect(lineHeight({ lineSpacing: -1, caps: true })).toBe(0.75);
    expect(lineHeight({ lineSpacing: 0, caps: false })).toBe(1.25);
    expect(lineHeight({ lineSpacing: 0, caps: false }, 1.35)).toBe(1.35);
    // Loose: a line and a half of space between lines of 1em.
    expect(lineHeight({ lineSpacing: 1, caps: true })).toBe(2.5);
    expect(wordGap({ wordSpacing: -1 })).toBe(-0.15);
    expect(wordGap({ wordSpacing: 1 })).toBe(0.6);
    expect(letterGap({ wordSpacing: -1 })).toBeCloseTo(-0.024);
    expect(letterGap({ wordSpacing: 0 })).toBe(0);
  });

  it("reads an older build's named steps and retired faces", () => {
    const old = normalizeLook({ font: "georgia", size: "xl", weight: "semibold", lineSpacing: "wide", wordSpacing: "tight" });
    expect(old.font).toBe("caslon");
    expect(sizeScale(old)).toBeCloseTo(1.3);
    expect(old.weight).toBe(-0.5);
    expect(lineHeight(old)).toBeCloseTo(1.5);
    expect(wordGap(old)).toBeCloseTo(-0.04);
    expect(normalizeLook({ font: "cormorant" }).font).toBe("eb-garamond");
    expect(normalizeLook({ size: "m", weight: "bold" })).toEqual(DEFAULT_LOOK);
  });

  it("gives the overhead EB Garamond unless overridden", () => {
    expect(resolveFont({ ...DEFAULT_LOOK, theme: "overhead" })).toBe("eb-garamond");
    expect(resolveFont({ ...DEFAULT_LOOK, theme: "overhead", font: "sans" })).toBe("sans");
  });

  it("keeps the old bold by default", () => {
    expect(faceStyle(DEFAULT_LOOK).fontWeight).toBe(700);
    expect(faceStyle({ ...DEFAULT_LOOK, weight: -1 }).fontWeight).toBe(400);
    expect(faceStyle({ ...DEFAULT_LOOK, weight: -0.5 }).fontWeight).toBe(550);
    expect(faceStyle({ ...DEFAULT_LOOK, weight: 1 }).fontWeight).toBe(900);
  });

  it("thickens single-weight faces with an outline, never a faux bold", () => {
    const bold = faceStyle({ ...DEFAULT_LOOK, font: "young-serif" });
    expect(bold.fontWeight).toBe(400);
    expect(bold.WebkitTextStrokeWidth).toBe("0.0249em");
    expect(faceStyle({ ...DEFAULT_LOOK, font: "young-serif", weight: -1 }).WebkitTextStrokeWidth)
      .toBeUndefined();
    // Caslon has a real bold: the default is it, unoutlined; past it, an outline.
    expect(faceStyle({ ...DEFAULT_LOOK, font: "caslon" })).toMatchObject({ fontWeight: 700 });
    expect(faceStyle({ ...DEFAULT_LOOK, font: "caslon" }).WebkitTextStrokeWidth).toBeUndefined();
    expect(faceStyle({ ...DEFAULT_LOOK, font: "caslon", weight: 1 }).WebkitTextStrokeWidth).toBe("0.015em");
    // Bebas Neue has one weight: as it comes by default, outlined heavier.
    expect(faceStyle({ ...DEFAULT_LOOK, font: "bebas" })).toEqual({ fontFamily: expect.stringContaining("Bebas Neue"), fontWeight: 400 });
    expect(faceStyle({ ...DEFAULT_LOOK, font: "bebas", weight: -1 }).WebkitTextStrokeWidth).toBeUndefined();
    expect(faceStyle({ ...DEFAULT_LOOK, font: "bebas", weight: 1 }).WebkitTextStrokeWidth).toBe("0.02em");
    expect(faceStyle({ ...DEFAULT_LOOK, font: "rubik", weight: 0.5 }).fontWeight).toBe(800);
  });

  it("standard size is exactly the old clamp", () => {
    const cqw = (n: number) => `${n}cqw`;
    expect(scaledClamp(DEFAULT_LOOK, 2, cqw, 5, 5)).toBe("clamp(2rem, 5cqw, 5rem)");
    expect(scaledClamp({ ...DEFAULT_LOOK, size: 0.75 }, 2, cqw, 5, 5)).toBe(
      "clamp(2.6rem, 6.5cqw, 6.5rem)",
    );
  });
});

describe("SlideStage themes", () => {
  it("renders white on black without a provider", () => {
    render(<SlideStage slide={slide} blankMode="none" />);
    const surface = screen.getByTestId("stage-surface");
    expect(surface.dataset.theme).toBe("dark");
    expect(surface.style.backgroundColor).toBe("rgb(0, 0, 0)");
    expect(screen.getByText("Line one").parentElement!.style.color).toBe("rgb(255, 255, 255)");
  });

  it("renders black on white", () => {
    render(
      <DisplayLookContext.Provider value={{ ...DEFAULT_LOOK, theme: "light" }}>
        <SlideStage slide={slide} blankMode="none" />
      </DisplayLookContext.Provider>,
    );
    expect(screen.getByTestId("stage-surface").style.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(screen.getByText("Line one").parentElement!.style.color).toBe("rgb(13, 13, 13)");
  });

  it("blanking black still blacks out a light theme", () => {
    render(
      <DisplayLookContext.Provider value={{ ...DEFAULT_LOOK, theme: "light" }}>
        <SlideStage slide={slide} blankMode="black" />
      </DisplayLookContext.Provider>,
    );
    expect(screen.getByTestId("stage-surface").style.backgroundColor).toBe("rgb(0, 0, 0)");
    expect(screen.queryByText("Line one")).toBeNull();
  });

  it("overhead renders in EB Garamond on a lit pane", () => {
    render(
      <DisplayLookContext.Provider value={{ ...DEFAULT_LOOK, theme: "overhead" }}>
        <SlideStage slide={slide} blankMode="none" />
      </DisplayLookContext.Provider>,
    );
    expect(screen.getByTestId("stage-surface").dataset.theme).toBe("overhead");
    expect(screen.getByText("Line one").parentElement!.style.fontFamily).toContain("EB Garamond");
  });

  it("sets capitals and spacing on the lyrics, and leaves them alone by default", () => {
    const { rerender } = render(
      <DisplayLookContext.Provider value={DEFAULT_LOOK}>
        <SlideStage slide={slide} blankMode="none" />
      </DisplayLookContext.Provider>,
    );
    const words = () => screen.getByText("Line one").parentElement!.style;
    expect(words().textTransform).toBe("");
    expect(words().lineHeight).toBe("");
    rerender(
      <DisplayLookContext.Provider
        value={{ ...DEFAULT_LOOK, theme: "gradient", caps: true, lineSpacing: 1, wordSpacing: 1 }}
      >
        <SlideStage slide={slide} blankMode="none" />
      </DisplayLookContext.Provider>,
    );
    expect(screen.getByTestId("stage-surface").dataset.theme).toBe("gradient");
    expect(words().textTransform).toBe("uppercase");
    expect(words().lineHeight).toBe("2.5");
    expect(words().wordSpacing).toBe("0.6em");
    // Letters open a sixth as much, on top of the capitals' own tracking.
    expect(words().letterSpacing).toBe("0.126em");
  });

  it("balances wrapped lines when lines are evened out", () => {
    render(
      <DisplayLookContext.Provider value={{ ...DEFAULT_LOOK, fit: true }}>
        <SlideStage slide={slide} blankMode="none" />
      </DisplayLookContext.Provider>,
    );
    expect(screen.getByText("Line one").getAttribute("style")).toContain("text-wrap: balance");
  });

  it("flips moving colour's words to dark right of the middle tone", () => {
    const at = (tone: number) => (
      <DisplayLookContext.Provider value={{ ...DEFAULT_LOOK, theme: "gradient", tone }}>
        <SlideStage slide={slide} blankMode="none" />
      </DisplayLookContext.Provider>
    );
    const { rerender } = render(at(0));
    const ink = () => screen.getByText("Line one").parentElement!.style.color;
    expect(ink()).toBe("rgb(255, 255, 255)");
    rerender(at(-0.9));
    expect(ink()).toBe("rgb(255, 255, 255)");
    rerender(at(0.2));
    expect(ink()).toBe("rgb(22, 22, 30)");
  });
});

describe("DisplayLookDialog", () => {
  beforeEach(() => localStorage.clear());

  it("saves a choice as soon as it's made", () => {
    render(<DisplayLookDialog onClose={() => {}} />);
    act(() => screen.getByRole("radio", { name: /Overhead projector/ }).click());
    // Size and spacing start folded away.
    expect(screen.queryByRole("slider", { name: "Size" })).toBeNull();
    act(() => screen.getByRole("button", { name: /Size and spacing/ }).click());
    fireEvent.change(screen.getByRole("slider", { name: "Size" }), { target: { value: "0.5" } });
    fireEvent.change(screen.getByRole("slider", { name: "Weight" }), { target: { value: "-0.5" } });
    // Near the middle snaps to the default.
    fireEvent.change(screen.getByRole("slider", { name: "Line spacing" }), { target: { value: "0.02" } });
    act(() => screen.getByRole("button", { name: /All caps/ }).click());
    expect(loadDisplayLook()).toEqual({
      ...DEFAULT_LOOK,
      theme: "overhead",
      size: 0.5,
      weight: -0.5,
      caps: true,
    });
    expect(screen.getByRole("radio", { name: /Overhead projector/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("offers a tone only for moving colour", () => {
    render(<DisplayLookDialog onClose={() => {}} />);
    expect(screen.queryByRole("slider", { name: "Tone" })).toBeNull();
    act(() => screen.getByRole("radio", { name: /Moving colour/ }).click());
    const tone = screen.getByRole("slider", { name: "Tone" });
    expect(screen.getByText("Northern lights")).toBeInTheDocument();
    fireEvent.change(tone, { target: { value: "0.34" } });
    expect(screen.getByText("Blue sky")).toBeInTheDocument();
    act(() => screen.getByRole("button", { name: "Tone: back to the default" }).click());
    expect(screen.getByText("Northern lights")).toBeInTheDocument();
  });
});
