/**
 * Moving colour's palettes, along the tone slider (-1..1, 0 in the middle).
 *
 * Left of the middle the skies are dark and the words white; right of it
 * they're light and the words dark, so the slider flips the ink exactly at
 * its middle dot. Between two named palettes each colour blends straight
 * across, and neighbours are chosen to blend through good colours too (dusk
 * into night is a deep purple, forest into the aurora a deep teal) rather
 * than through mud.
 *
 *   dark:  dusk · night sky · forest · northern lights (the middle)
 *   light: morning mist · blue sky · sunset · golden hour
 */

type RGBA = [number, number, number, number];

interface Palette {
  name: string;
  /** The sky behind the colour. */
  base: RGBA;
  /** Four soft lights, at the places `driftBackground` puts them. */
  lights: [RGBA, RGBA, RGBA, RGBA];
}

const hex = (h: string, a = 1): RGBA => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
  a,
];

const DUSK: Palette = {
  name: "Dusk",
  base: hex("#12040c"),
  lights: [hex("#b8202e", 0.62), hex("#7a1464", 0.6), hex("#e0661e", 0.42), hex("#3c1478", 0.55)],
};
const NIGHT: Palette = {
  name: "Night sky",
  base: hex("#03050f"),
  lights: [hex("#2e46a0", 0.6), hex("#50308a", 0.5), hex("#1a3270", 0.5), hex("#6478c0", 0.28)],
};
const FOREST: Palette = {
  name: "Forest",
  base: hex("#040e0a"),
  lights: [hex("#1e643c", 0.5), hex("#145046", 0.45), hex("#5a7832", 0.3), hex("#0f3c32", 0.4)],
};
/** The middle: the drift Moving colour first shipped with. */
const AURORA: Palette = {
  name: "Northern lights",
  base: hex("#070a18"),
  lights: [hex("#4056be", 0.55), hex("#763aa0", 0.45), hex("#1c768a", 0.35), hex("#283c96", 0.35)],
};
const MIST: Palette = {
  name: "Morning mist",
  base: hex("#ebe8f2"),
  lights: [hex("#bec8f0", 0.7), hex("#dcbee6", 0.6), hex("#bee6dc", 0.55), hex("#ffffff", 0.6)],
};
const SKY: Palette = {
  name: "Blue sky",
  base: hex("#cfe3f5"),
  lights: [hex("#78afeb", 0.55), hex("#ffffff", 0.75), hex("#a0cdf5", 0.6), hex("#ebf5ff", 0.7)],
};
const SUNSET: Palette = {
  name: "Sunset",
  base: hex("#f6d4bc"),
  lights: [hex("#f6845a", 0.6), hex("#e8608c", 0.45), hex("#ffbe64", 0.6), hex("#b47ec8", 0.4)],
};
const GOLDEN: Palette = {
  name: "Golden hour",
  base: hex("#f1d49a"),
  lights: [hex("#e8961e", 0.62), hex("#f5b84a", 0.65), hex("#d2642a", 0.48), hex("#ffe6a8", 0.55)],
};

const DARK = [DUSK, NIGHT, FOREST, AURORA]; // at -1, -2/3, -1/3, 0
const LIGHT = [MIST, SKY, SUNSET, GOLDEN]; //  at  0+, 1/3, 2/3, 1

/** Within this of the middle, the slider sits on the default. */
export const TONE_SNAP = 0.03;

/** Whether a tone's words are dark (a light sky). */
export function toneIsLight(tone: number): boolean {
  return tone > TONE_SNAP;
}

function mix(a: RGBA, b: RGBA, t: number): RGBA {
  return [0, 1, 2, 3].map((i) => a[i]! + (b[i]! - a[i]!) * t) as RGBA;
}

function blend(a: Palette, b: Palette, t: number): Palette {
  return {
    name: t < 0.5 ? a.name : b.name,
    base: mix(a.base, b.base, t),
    lights: a.lights.map((c, i) => mix(c, b.lights[i]!, t)) as Palette["lights"],
  };
}

/** The palette at a tone. */
export function paletteAt(tone: number): Palette {
  const t = Math.max(-1, Math.min(1, tone));
  if (!toneIsLight(t)) {
    // -1..0 across the four dark palettes.
    const x = Math.min(3, (t + 1) * 3);
    const i = Math.min(2, Math.floor(x));
    return blend(DARK[i]!, DARK[i + 1]!, x - i);
  }
  const x = Math.min(3, t * 3);
  const i = Math.min(2, Math.floor(x));
  return blend(LIGHT[i]!, LIGHT[i + 1]!, x - i);
}

/** The name of the nearest palette, for the slider's label. */
export function toneName(tone: number): string {
  if (Math.abs(tone) <= TONE_SNAP) return AURORA.name;
  if (tone < 0) return DARK[Math.round((tone + 1) * 3)]!.name;
  return LIGHT[Math.round(tone * 3)]!.name;
}

const css = ([r, g, b, a]: RGBA) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${+a.toFixed(3)})`;

/**
 * The background for a tone. `still` spreads the lights wider, for a
 * thumbnail the size of the screen (the moving layer is 1.5x the screen, so
 * its lights are drawn smaller to look the same).
 */
export function driftBackground(tone: number, still = false): string {
  const p = paletteAt(tone);
  const [a, b, c, d] = p.lights;
  const k = still ? 1.8 : 1;
  return [
    `radial-gradient(circle at 32% 36%, ${css(a)}, transparent ${30 * k}%)`,
    `radial-gradient(circle at 68% 64%, ${css(b)}, transparent ${32 * k}%)`,
    `radial-gradient(circle at 62% 28%, ${css(c)}, transparent ${28 * k}%)`,
    `radial-gradient(circle at 36% 72%, ${css(d)}, transparent ${30 * k}%)`,
    css(p.base),
  ].join(", ");
}

/** The sky's own colour: a band beside the drift (the scripture lower third). */
export function toneBase(tone: number): string {
  return css(paletteAt(tone).base);
}

/** One colour that stands for the tone: the sky lit by its first light. */
function swatch(tone: number): string {
  const p = paletteAt(tone);
  const [r, g, b, a] = p.lights[0];
  return css([...mix(p.base, [r, g, b, 1], a * 0.8).slice(0, 3), 1] as RGBA);
}

/** The tone slider's track: every palette in order, with the hard switch
 * from dark to light at the middle. */
export function toneTrack(): string {
  const stops: string[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = -1 + i / 12;
    stops.push(`${swatch(t)} ${((i / 12) * 50).toFixed(1)}%`);
  }
  for (let i = 0; i <= 12; i++) {
    const t = Math.max(TONE_SNAP + 0.001, i / 12);
    stops.push(`${swatch(t)} ${(50 + (i / 12) * 50).toFixed(1)}%`);
  }
  return `linear-gradient(to right, ${stops.join(", ")})`;
}
