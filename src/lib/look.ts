/**
 * How projected words look: the look's types, its options, and turning a
 * look into style. Pure, so every client draws slides the same way; the
 * desktop's storage and sync of the look are in `displayLook.ts`.
 */

import { createContext, useContext, type CSSProperties } from "react";

// Fonts bundled through fontsource so they work offline. Variable where the
// face has a variable cut, so the weight slider moves smoothly; a browser only
// fetches a file once text actually renders in it.
import "@fontsource-variable/eb-garamond/wght.css";
import "@fontsource-variable/montserrat/wght.css";
import "@fontsource-variable/oswald/wght.css";
import "@fontsource-variable/rubik/wght.css";
import "@fontsource/bebas-neue/400.css";
import "@fontsource/libre-caslon-text/400.css";
import "@fontsource/libre-caslon-text/700.css";
import "@fontsource/young-serif/400.css";

export type DisplayTheme = "dark" | "light" | "overhead" | "gradient";
/** `auto` = the theme's own typeface (sans, or EB Garamond for the overhead). */
/** A font installed on the computer, by family name ("system:Avenir Next").
 * Only drawn where it's installed; elsewhere the app's sans stands in. */
export type SystemFont = `system:${string}`;

export type DisplayFont =
  | "auto"
  | "sans"
  | "rounded"
  | "rubik"
  | "montserrat"
  | "oswald"
  | "bebas"
  | "eb-garamond"
  | "caslon"
  | "young-serif";

/**
 * The continuous settings are each a slider position from -1 to 1 with 0 the
 * default, so every slider has its default in the middle. What a position
 * means (a size, a weight, a spacing) is decided below, per setting.
 */
export interface DisplayLook {
  theme: DisplayTheme;
  font: DisplayFont | SystemFont;
  size: number;
  /** Relative to each face: 0 is the weight the lyrics always had. */
  weight: number;
  /** Every letter a capital. */
  caps: boolean;
  /** "Even out lines": balanced wrapping, justified passages, and size and
   * spacing nudged so a song's slides sit at a similar width (`slideFit.ts`). */
  fit: boolean;
  lineSpacing: number;
  wordSpacing: number;
  /** Moving colour's palette: below 0 dark skies with white words, above
   * it light ones with dark words (`tones.ts`). */
  tone: number;
}

export const DEFAULT_LOOK: DisplayLook = {
  theme: "dark",
  font: "auto",
  size: 0,
  weight: 0,
  caps: false,
  fit: false,
  lineSpacing: 0,
  wordSpacing: 0,
  tone: 0,
};

export const THEME_OPTIONS: { value: DisplayTheme; label: string; hint: string }[] = [
  { value: "dark", label: "White on black", hint: "The default. Best in a dark room." },
  { value: "light", label: "Black on white", hint: "For bright rooms and weak projectors." },
  { value: "overhead", label: "Overhead projector", hint: "Warm lit glass, like a transparency." },
  { value: "gradient", label: "Moving colour", hint: "Soft colour that drifts slowly behind the words." },
];

/** Vetted for legibility at a distance. Sans and rounded are the system's;
 * the rest are bundled (imports above). */
export const FONT_OPTIONS: { value: DisplayFont; label: string; hint: string }[] = [
  { value: "auto", label: "Match the theme", hint: "Sans, or EB Garamond on the overhead" },
  { value: "sans", label: "Modern sans", hint: "Clean and neutral" },
  { value: "rounded", label: "Rounded", hint: "Soft and friendly" },
  { value: "rubik", label: "Rubik", hint: "Modern, with softened corners" },
  { value: "montserrat", label: "Montserrat", hint: "Wide and geometric, strong in capitals" },
  { value: "oswald", label: "Oswald", hint: "Tall and narrow, made for capitals" },
  { value: "bebas", label: "Bebas Neue", hint: "Bold poster capitals, always all caps" },
  { value: "eb-garamond", label: "EB Garamond", hint: "The hymnal classic" },
  { value: "caslon", label: "Libre Caslon Text", hint: "Sturdy, bookish" },
  { value: "young-serif", label: "Young Serif", hint: "Heavy and warm" },
];

/** Faces earlier builds offered, to the nearest one still here. */
const RETIRED_FONTS: Record<string, DisplayFont> = {
  cormorant: "eb-garamond",
  radley: "eb-garamond",
  times: "caslon",
  georgia: "caslon",
};

/** -1..1 → low..mid..high, straight lines either side of the middle. */
function along(p: number, low: number, mid: number, high: number): number {
  return p < 0 ? mid + p * (mid - low) : mid + p * (high - mid);
}

/** Multiplier on each stage's own fitted size; 0 is exactly the old size. */
export function sizeScale(look: Pick<DisplayLook, "size">): number {
  return along(look.size, 0.7, 1, 1.4);
}

/** The lyrics' line height (`leading-tight`); scripture passes its own. */
export const LYRIC_LEADING = 1.25;

/**
 * Line height for a stage whose own is `leading`. At the tight end lines
 * just touch: a mixed-case line's ascenders meet the descenders above at
 * about 0.95; capitals have neither, so theirs meet at about cap height.
 * At the loose end there's a line and a half of space between lines.
 */
export function lineHeight(look: Pick<DisplayLook, "lineSpacing" | "caps">, leading = LYRIC_LEADING): number {
  return along(look.lineSpacing, look.caps ? 0.75 : 0.95, leading, 2.5);
}

/** Extra room between words, in em. At the tight end words just touch:
 * a bold sans's space is about 0.2em, and the tightened letters take a
 * little more of it (`letterGap`, once for the space and once before it). */
export function wordGap(look: Pick<DisplayLook, "wordSpacing">): number {
  return along(look.wordSpacing, -0.15, 0, 0.6);
}

/** Letters open and close with the words, more gently, so a line keeps
 * its texture: about a sixth of the word gap. */
export function letterGap(look: Pick<DisplayLook, "wordSpacing">): number {
  return wordGap(look) * 0.16;
}

/**
 * Each face's weight at the slider's ends and middle (its old "bold"), and
 * how it gets there. A variable face renders any weight up to `top`; a
 * static one renders the nearest of `real` at or below the target. Past what
 * the face has, a hairline outline in the text's own colour thickens the
 * strokes evenly (`stroke` em per 100 weight) — a browser's faux bold would
 * smear instead. EB Garamond clogs past 700 at projector size.
 */
interface Face {
  stack: string;
  weights: [low: number, mid: number, high: number];
  top: number;
  real?: number[];
  stroke: number;
}

const FACES: Record<Exclude<DisplayFont, "auto">, Face> = {
  // `ui-rounded` (SF Pro Rounded) first: it has every weight, where Arial
  // Rounded is bold-only and would ignore the weight setting.
  sans: {
    stack: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    weights: [400, 700, 900],
    top: 900,
    stroke: 0.01,
  },
  rounded: {
    stack: 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Helvetica Neue", Arial, sans-serif',
    weights: [400, 700, 900],
    top: 900,
    stroke: 0.01,
  },
  rubik: {
    stack: '"Rubik Variable", Rubik, "Helvetica Neue", Arial, sans-serif',
    weights: [400, 700, 900],
    top: 900,
    stroke: 0.01,
  },
  // One weight, and already heavy: its default is that weight as it comes;
  // there's nothing lighter, so the slider's left half stays at it.
  bebas: {
    stack: '"Bebas Neue", "Oswald Variable", Impact, "Arial Narrow", sans-serif',
    weights: [400, 400, 600],
    top: 400,
    real: [400],
    stroke: 0.01,
  },
  montserrat: {
    stack: '"Montserrat Variable", Montserrat, "Helvetica Neue", Arial, sans-serif',
    weights: [400, 700, 900],
    top: 900,
    stroke: 0.01,
  },
  oswald: {
    stack: '"Oswald Variable", Oswald, "Arial Narrow", "Helvetica Neue", sans-serif',
    weights: [300, 500, 700],
    top: 700,
    stroke: 0.01,
  },
  "eb-garamond": {
    stack: '"EB Garamond Variable", "EB Garamond", Garamond, Georgia, serif',
    weights: [400, 600, 750],
    top: 700,
    stroke: 0.01,
  },
  caslon: {
    stack: '"Libre Caslon Text", "Big Caslon", Georgia, serif',
    weights: [400, 700, 850],
    top: 700,
    real: [400, 700],
    stroke: 0.01,
  },
  "young-serif": {
    stack: '"Young Serif", Georgia, serif',
    weights: [400, 700, 850],
    top: 400,
    real: [400],
    stroke: 0.0083,
  },
};

/** The typeface a look actually renders in. */
export function resolveFont(look: Pick<DisplayLook, "font" | "theme">): Exclude<DisplayFont, "auto"> | SystemFont {
  if (look.font !== "auto") return look.font;
  return look.theme === "overhead" ? "eb-garamond" : "sans";
}

export const isSystemFont = (font: string): font is SystemFont => font.startsWith("system:");

/** A system font's family name, safe inside a CSS string. */
export function systemFamily(font: SystemFont): string {
  return font.slice("system:".length).replace(/["\\;{}<>]/g, "").trim();
}

/**
 * A system font, treated as variable: the browser picks the nearest weight
 * the family has (and thickens it only when the family has no bold). The
 * app's sans stands in on a computer without it.
 */
function systemFace(font: SystemFont): Face {
  return { ...FACES.sans, stack: `"${systemFamily(font)}", ${FACES.sans.stack}` };
}

function faceOf(look: Pick<DisplayLook, "font" | "theme">): Face {
  const font = resolveFont(look);
  return isSystemFont(font) ? systemFace(font) : FACES[font];
}

export function fontStack(look: Pick<DisplayLook, "font" | "theme">): string {
  return faceOf(look).stack;
}

/** What a look's typeface is called, for a picker. */
export function fontLabel(font: DisplayFont | SystemFont): string {
  return isSystemFont(font) ? systemFamily(font) : (FONT_OPTIONS.find((o) => o.value === font)?.label ?? font);
}

/** Family, weight and any thickening outline, as inline style. */
export function faceStyle(look: Pick<DisplayLook, "font" | "theme" | "weight">): CSSProperties {
  const face = faceOf(look);
  const target = along(look.weight, ...face.weights);
  const capped = Math.min(target, face.top);
  const w = face.real ? Math.max(...face.real.filter((r) => r <= capped + 0.5), face.real[0]!) : capped;
  const stroke = ((target - w) / 100) * face.stroke;
  return {
    fontFamily: face.stack,
    fontWeight: Math.round(w),
    ...(stroke > 0.0005 ? { WebkitTextStrokeWidth: `${+stroke.toFixed(4)}em` } : {}),
  };
}

/** Capitals' own tracking, in em: set solid they crowd at a distance. */
export const CAPS_TRACKING = 0.03;

/** Capitals and spacing, as inline style. Capitals get a little tracking:
 * set solid they crowd at a distance. At the default the line height is
 * left alone, so each stage keeps its own. */
export function textStyle(look: DisplayLook, leading = LYRIC_LEADING): CSSProperties {
  const word = wordGap(look);
  const letters = (look.caps ? CAPS_TRACKING : 0) + letterGap(look);
  return {
    ...(look.caps ? { textTransform: "uppercase" } : {}),
    ...(look.lineSpacing !== 0 ? { lineHeight: +lineHeight(look, leading).toFixed(3) } : {}),
    ...(word !== 0 ? { wordSpacing: `${+word.toFixed(3)}em` } : {}),
    ...(Math.abs(letters) > 0.0005 ? { letterSpacing: `${+letters.toFixed(4)}em` } : {}),
  };
}

/** `clamp(min, n cqw, max)` scaled by the look's size, `cqw` supplied by
 * the caller (it may be a px fallback — see `useContainerUnits`). */
export function scaledClamp(
  look: DisplayLook,
  minRem: number,
  cqwValue: (n: number) => string,
  cqwN: number,
  maxRem: number,
): string {
  const k = sizeScale(look);
  const r = (n: number) => `${+(n * k).toFixed(3)}rem`;
  return `clamp(${r(minRem)}, ${cqwValue(+(cqwN * k).toFixed(3))}, ${r(maxRem)})`;
}

function pick<T extends string>(raw: unknown, options: { value: T }[], fallback: T): T {
  return options.some((o) => o.value === raw) ? (raw as T) : fallback;
}

/** A slider position, from a number or an older build's named step. */
function position(raw: unknown, legacy: Record<string, number>): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(-1, Math.min(1, raw));
  return typeof raw === "string" ? (legacy[raw] ?? 0) : 0;
}

// The named steps earlier builds saved, at the positions that draw them
// (nearly) the same: e.g. size "l" was 1.15x, which is 0.375 along 1..1.4.
const LEGACY_SIZE = { s: -0.5, m: 0, l: 0.375, xl: 0.75 };
const LEGACY_WEIGHT = { regular: -1, semibold: -0.5, bold: 0 };
const LEGACY_LINE = { tight: -0.57, normal: 0, wide: 0.2 };
const LEGACY_WORD = { tight: -0.27, normal: 0, wide: 0.42 };

/** Coerce anything (storage, an older build's payload) into a valid look. */
export function normalizeLook(raw: unknown): DisplayLook {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const font = typeof o.font === "string" ? (RETIRED_FONTS[o.font] ?? o.font) : o.font;
  return {
    theme: pick(o.theme, THEME_OPTIONS, DEFAULT_LOOK.theme),
    font:
      typeof font === "string" && isSystemFont(font) && font.length <= 120 && systemFamily(font)
        ? font
        : pick(font, FONT_OPTIONS, DEFAULT_LOOK.font),
    size: position(o.size, LEGACY_SIZE),
    weight: position(o.weight, LEGACY_WEIGHT),
    caps: o.caps === true,
    fit: o.fit === true,
    lineSpacing: position(o.lineSpacing, LEGACY_LINE),
    wordSpacing: position(o.wordSpacing, LEGACY_WORD),
    tone: position(o.tone, {}),
  };
}

/** An item's stored look (JSON), or null for "use the default". */
export function parseLook(json: string | null | undefined): DisplayLook | null {
  if (!json) return null;
  try {
    return normalizeLook(JSON.parse(json));
  } catch {
    return null;
  }
}

/**
 * The look a setlist item is shown in: its own, else scripture's for a
 * passage, else the default.
 */
export function lookForItem(
  base: DisplayLook,
  scripture: DisplayLook | null,
  item: { kind?: string; look?: string | null } | null | undefined,
): DisplayLook {
  return parseLook(item?.look) ?? (item?.kind === "scripture" ? scripture : null) ?? base;
}

// --- context -----------------------------------------------------------------

export const DisplayLookContext = createContext<DisplayLook>(DEFAULT_LOOK);

export function useStageLook(): DisplayLook {
  return useContext(DisplayLookContext);
}
