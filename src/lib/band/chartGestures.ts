/**
 * Touch on a chart, for a musician with a hand free for a moment: one finger
 * across changes the song (or the page), two fingers apart or together change
 * the text size. Scrolling up and down is still the browser's.
 *
 * Touch events, not pointer events: Safari cancels those as soon as it takes
 * the touch for a scroll or a zoom.
 */

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** A swipe goes at least this far, and mostly sideways, within this long. */
const SWIPE_PX = 60;
const SWIPE_SLOPE = 2;
const SWIPE_MS = 700;
/** From the screen's edges a swipe is the browser's own (Back). */
const EDGE_PX = 24;

/** The text sizes "Aa" goes between. */
export const SMALLEST_SCALE = 0.7;
export const LARGEST_SCALE = 2;
/** Fingers resting on the glass aren't a pinch until they've moved this much. */
const PINCH_MIN = 0.03;
/** A pinch goes in steps, so the words don't wrap anew on every frame. */
const SCALE_STEP = 0.05;

/** On a chart that fits its text to the page, the sizes between these look the
 * same: larger starts from one, smaller from the other. */
export interface ScaleReach {
  smaller: number;
  larger: number;
}

export interface ChartGestures {
  /** 1: on to the next (the finger goes left). -1: back. Absent: nothing to go to. */
  onSwipe?: (by: 1 | -1) => void;
  scale: number;
  onScale: (scale: number) => void;
  reach?: ScaleReach;
  /** Something else says where the page is: the singing, or (when this
   * changes) the slide that came up. The line under a pinch isn't held then. */
  gliding?: boolean;
  at?: number;
  /** When this changes, `chart` is another element. */
  layout?: unknown;
}

/** The text size a pinch asks for, from how far apart the fingers were and are. */
export function pinchedScale(from: number, apart: number, now: number): number {
  const scale = apart > 0 ? from * (now / apart) : from;
  const stepped = Math.round(scale / SCALE_STEP) * SCALE_STEP;
  return +Math.min(LARGEST_SCALE, Math.max(SMALLEST_SCALE, stepped)).toFixed(2);
}

/** Which way a finger swiped, if it did. `x` and `y`: how far it went. */
export function swiped({ x, y, ms, startX, width }: { x: number; y: number; ms: number; startX: number; width: number }): 1 | -1 | null {
  if (startX < EDGE_PX || startX > width - EDGE_PX) return null;
  if (ms > SWIPE_MS || Math.abs(x) < SWIPE_PX || Math.abs(x) < Math.abs(y) * SWIPE_SLOPE) return null;
  return x < 0 ? 1 : -1;
}

const apart = (t: Touch[]) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);

export function useChartGestures(chart: RefObject<HTMLElement | null>, gestures: ChartGestures): void {
  const latest = useRef(gestures);
  latest.current = gestures;
  /** The line between the fingers, and where it was: it stays there. */
  const held = useRef<{ line: Element; top: number } | null>(null);

  useLayoutEffect(() => {
    held.current = null;
  }, [gestures.at]);
  useLayoutEffect(() => {
    const el = chart.current;
    const h = held.current;
    if (el && h?.line.isConnected) el.scrollTop += h.line.getBoundingClientRect().top - h.top;
  }, [chart, gestures.scale]);

  useEffect(() => {
    const el = chart.current;
    if (!el) return;
    let finger: { x: number; y: number; at: number } | null = null;
    let pinch: { apart: number; scale: number; reach?: ScaleReach } | null = null;

    // Only fingers on the chart: a thumb may be holding the tablet by its edge.
    const fingers = (e: TouchEvent) => [...e.touches].filter((t) => el.contains(t.target as Node));

    const start = (e: TouchEvent) => {
      const on = fingers(e);
      if (on.length === 1) {
        const t = on[0]!;
        finger = { x: t.clientX, y: t.clientY, at: e.timeStamp };
        return;
      }
      // A second finger: it was never a swipe.
      finger = null;
      pinch = null;
      held.current = null;
      if (on.length !== 2) return;
      pinch = { apart: apart(on), scale: latest.current.scale, reach: latest.current.reach };
      if (latest.current.gliding) return;
      const [a, b] = [on[0]!, on[1]!];
      const under = document.elementFromPoint?.((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
      const line = under?.closest("[data-from], [data-slide]");
      if (line && el.contains(line)) held.current = { line, top: line.getBoundingClientRect().top };
    };
    const move = (e: TouchEvent) => {
      const on = fingers(e);
      if (!pinch || on.length !== 2) return;
      e.preventDefault(); // not the whole page's zoom, nor a scroll
      const now = apart(on);
      const by = pinch.apart > 0 ? now / pinch.apart - 1 : 0;
      const from = by > 0 ? pinch.reach?.larger : pinch.reach?.smaller;
      const scale = from === undefined ? pinchedScale(pinch.scale, pinch.apart, now) : Math.abs(by) < PINCH_MIN ? pinch.scale : pinchedScale(from, pinch.apart, now);
      if (scale !== latest.current.scale) latest.current.onScale(scale);
    };
    const end = (e: TouchEvent) => {
      const left = fingers(e).length;
      if (left < 2) {
        pinch = null;
        held.current = null;
      }
      const from = finger;
      finger = null;
      const t = e.changedTouches[0];
      if (!from || !t || left > 0) return;
      // Moving the end of a selection isn't a swipe.
      if (!(window.getSelection?.()?.isCollapsed ?? true)) return;
      const by = swiped({ x: t.clientX - from.x, y: t.clientY - from.y, ms: e.timeStamp - from.at, startX: from.x, width: window.innerWidth });
      if (by) latest.current.onSwipe?.(by);
    };
    const cancel = () => {
      finger = null;
      pinch = null;
      held.current = null;
    };
    // Safari's own pinch, which `touch-action` alone doesn't always stop.
    const noZoom = (e: Event) => e.preventDefault();

    const before = el.style.touchAction;
    el.style.touchAction = "pan-y";
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end, { passive: true });
    el.addEventListener("touchcancel", cancel, { passive: true });
    el.addEventListener("gesturestart", noZoom);
    return () => {
      el.style.touchAction = before;
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", cancel);
      el.removeEventListener("gesturestart", noZoom);
    };
  }, [chart, gestures.layout]);
}
