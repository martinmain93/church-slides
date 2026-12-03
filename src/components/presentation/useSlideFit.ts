/**
 * "Even out lines" on a real stage: measures the slide's lines in the
 * look's actual face and hands them to `fitSlide` (lib/slideFit.ts).
 *
 * The song's other slides come from `SongContext`, which whoever knows the
 * song provides (the single-screen presentation, and the audience window
 * from its payload). Without it a slide is evened out on its own.
 */

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { CAPS_TRACKING, faceStyle, letterGap, wordGap, type DisplayLook } from "@/lib/look";
import { fitSlide, NO_FIT, type SlideFit } from "@/lib/slideFit";

/** The lyrics of every slide of the song on screen, or null. */
export const SongContext = createContext<string[] | null>(null);

/** jsdom has no canvas, and says so on the console: don't ask it. */
const CAN_MEASURE =
  typeof document !== "undefined" &&
  !(typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent));

let canvas: CanvasRenderingContext2D | null | undefined;
function context(): CanvasRenderingContext2D | null {
  if (canvas === undefined) canvas = CAN_MEASURE ? document.createElement("canvas").getContext("2d") : null;
  return canvas;
}

/** A line's natural width in em, in the look's face, with its own spacing. */
function measurer(look: DisplayLook): ((line: string) => number) | null {
  const ctx = context();
  if (!ctx) return null;
  const face = faceStyle(look);
  const font = `${face.fontWeight} 100px ${face.fontFamily}`;
  const letter = (look.caps ? CAPS_TRACKING : 0) + letterGap(look);
  const word = wordGap(look);
  const cache = new Map<string, number>();
  return (line) => {
    let w = cache.get(line);
    if (w === undefined) {
      const text = look.caps ? line.toUpperCase() : line;
      ctx.font = font;
      const spaces = (text.match(/ /g) ?? []).length;
      w = ctx.measureText(text).width / 100 + [...text].length * letter + spaces * word;
      cache.set(line, w);
    }
    return w;
  };
}

/**
 * The fit for the slide in `textRef`, whose font size already includes the
 * scale this returns (the hook divides it back out to find its base).
 * `lyrics` undefined = off.
 */
export function useSlideFit(
  lyrics: string | undefined,
  look: DisplayLook,
  textRef: React.RefObject<HTMLElement | null>,
): SlideFit {
  const song = useContext(SongContext);
  const [avail, setAvail] = useState(0);
  const [fontsTick, setFontsTick] = useState(0);
  const applied = useRef(1);
  const fontKey = `${look.font}|${look.theme}|${look.weight}|${look.caps}|${look.wordSpacing}`;

  // Redo once the face has loaded: measured in a fallback it's all wrong.
  useEffect(() => {
    if (lyrics === undefined || !CAN_MEASURE || !document.fonts) return;
    const face = faceStyle(look);
    let live = true;
    document.fonts
      .load(`${face.fontWeight} 100px ${face.fontFamily}`)
      .then(() => live && setFontsTick((n) => n + 1))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyrics === undefined, fontKey]);

  // The width the lines have, in em of the slide's base font size.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (lyrics === undefined || !el) return;
    const read = () => {
      const cs = getComputedStyle(el);
      const px = parseFloat(cs.fontSize) / applied.current;
      const max = cs.maxWidth.endsWith("px") ? parseFloat(cs.maxWidth) : (el.parentElement?.clientWidth ?? 0) * 0.9;
      const next = px > 0 ? +(max / px).toFixed(3) : 0;
      setAvail((prev) => (prev === next ? prev : next));
    };
    read();
    if (typeof ResizeObserver === "undefined" || !el.parentElement) return;
    const ro = new ResizeObserver(read);
    ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [lyrics, look.size, textRef]);

  const fit = useMemo(() => {
    if (lyrics === undefined) return NO_FIT;
    const measure = measurer(look);
    if (!measure) return NO_FIT;
    return fitSlide(lyrics, song ?? [lyrics], measure, avail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyrics, song, avail, fontKey, fontsTick]);
  applied.current = fit.scale;
  return fit;
}

/** A line's style under a fit: its spacing, plus the look's own. */
export function lineFitStyle(look: DisplayLook, fit: SlideFit, i: number): React.CSSProperties | undefined {
  const extra = fit.lines[i];
  if (!extra) return undefined;
  const letter = (look.caps ? CAPS_TRACKING : 0) + letterGap(look) + extra.letter;
  const word = wordGap(look) + extra.word;
  return { letterSpacing: `${+letter.toFixed(4)}em`, wordSpacing: `${+word.toFixed(4)}em` };
}
