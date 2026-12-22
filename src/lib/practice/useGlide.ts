/**
 * Glides a chart so the line being sung stays in one place on the screen.
 *
 * Scrolling by hand always wins: the glide lets go at once, and takes hold
 * again when the singing reaches what's on the screen (or on a tap, which the
 * caller does). Writes the scroll position itself, once a frame, so a track
 * costs one React render rather than sixty a second.
 *
 * It also marks the part of the song being sung (`data-singing`, a bar beside
 * it), for as long as words are heard.
 */

import { useEffect, useRef, type RefObject } from "react";

import { trackWordAt, type FlowTrack } from "@/lib/presentation/flow";

/** Where the sung line sits, from the top: the next lines are what's needed. */
export const ANCHOR = 0.3;
const EASE_SECONDS = 0.45;
/** A scroll is over once nothing has moved for this long. */
const HAND_REST_MS = 1_200;
/** The singing has reached the reader's place when they're this close. */
const REACHED_PX = 24;
/** Where one part meets the next the place wavers: the bar moves to another
 * once it's been the one sung for this long. */
const SETTLED_MS = 1_200;

export interface Glide {
  track: FlowTrack | null;
  following: boolean;
  /** Words are being heard. */
  words?: boolean;
  onHand: () => void;
  onReached: () => void;
}

export interface TimedLine {
  from: number;
  to: number;
  top: number;
  height: number;
}

/** How far down the chart a (fractional) word is. */
export function wordY(lines: TimedLine[], word: number): number {
  for (const l of lines) {
    if (word < l.from) return l.top;
    if (word < l.to) return l.top + ((word - l.from) / (l.to - l.from)) * l.height;
  }
  const last = lines[lines.length - 1];
  return last ? last.top + last.height : 0;
}

/** The line being sung. A track waiting at the end of a slide (`limit`) is
 * still on that slide, not the one it's waiting for. */
export function sungLine<T extends { from: number; to: number }>(lines: T[], word: number, limit: number): T | undefined {
  const waiting = word >= limit ? lines.filter((l) => l.to <= limit) : [];
  return waiting[waiting.length - 1] ?? lines.find((l) => word < l.to) ?? lines[lines.length - 1];
}

/** Only one part is marked; none when nothing is being sung. */
function mark(el: HTMLElement, part: Element | null | undefined): void {
  for (const old of el.querySelectorAll("[data-singing]")) if (old !== part) old.removeAttribute("data-singing");
  if (part && !part.hasAttribute("data-singing")) part.setAttribute("data-singing", "");
}

function measure(el: HTMLElement): TimedLine[] {
  const top = el.getBoundingClientRect().top - el.scrollTop;
  return [...el.querySelectorAll<HTMLElement>("[data-from]")].map((line) => {
    const r = line.getBoundingClientRect();
    return { from: Number(line.dataset.from), to: Number(line.dataset.to), top: r.top - top, height: r.height };
  });
}

export function useGlide(scroller: RefObject<HTMLElement | null>, glide: Glide | undefined): void {
  const latest = useRef(glide);
  latest.current = glide;
  const handAt = useRef(-Infinity);
  /** Whether the line sung was in view, last frame: kept from track to track,
   * since a jump to what's on the screen comes as a new one. */
  const onScreen = useRef(true);
  const track = glide?.track ?? null;
  const words = Boolean(glide?.words);
  /** The part being sung, and since when. */
  const sung = useRef<{ part: Element | null; since: number }>({ part: null, since: 0 });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (!track || !words) return mark(el, null);
    const lines = [...el.querySelectorAll<HTMLElement>("[data-from]")]
      .map((line) => ({ line, from: Number(line.dataset.from), to: Number(line.dataset.to) }))
      .filter((l) => l.to > l.from);
    const show = () => {
      const now = Date.now();
      const part = sungLine(lines, trackWordAt(track, now), track.limit)?.line.closest("[data-part]") ?? null;
      if (part !== sung.current.part) sung.current = { part, since: now };
      if (now - sung.current.since >= SETTLED_MS || !el.querySelector("[data-singing]")) mark(el, part);
    };
    show();
    const timer = setInterval(show, 200);
    return () => clearInterval(timer);
  }, [scroller, track, words]);

  useEffect(() => {
    const el = scroller.current;
    if (!el || !track) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let lines = measure(el);
    let pos = el.scrollTop;
    /** Where the last frame left it: anywhere else, someone scrolled. */
    let left = pos;
    let size = `${el.scrollHeight}:${el.clientHeight}`;
    let last = performance.now();
    let frame = 0;

    const hand = () => {
      handAt.current = performance.now();
      // Every time: someone still scrolling is still reading.
      latest.current?.onHand();
    };
    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const g = latest.current;
      if (!g || lines.length === 0) return;
      const nowSize = `${el.scrollHeight}:${el.clientHeight}`;
      if (nowSize !== size) {
        // Text size, a turned phone: the lines moved, not the reader.
        size = nowSize;
        lines = measure(el);
        pos = left = el.scrollTop;
      } else if (Math.abs(el.scrollTop - left) > 2) {
        hand();
        pos = left = el.scrollTop;
      }
      const word = trackWordAt(track, Date.now());
      const y = still ? (lines.find((l) => word < l.to) ?? lines[lines.length - 1]!).top : wordY(lines, word);
      const h = el.clientHeight;
      const target = Math.max(0, Math.min(el.scrollHeight - h, y - h * ANCHOR));

      if (!g.following || now - handAt.current < HAND_REST_MS) {
        const seen = y >= el.scrollTop && y <= el.scrollTop + h * 0.9;
        const reached = Math.abs(target - el.scrollTop) < REACHED_PX || (seen && !onScreen.current);
        onScreen.current = seen;
        if (!g.following && reached && now - handAt.current >= HAND_REST_MS) g.onReached();
        pos = left = el.scrollTop;
        return;
      }
      // Further than a screen (back to the first verse): straight there, as
      // a screenful of lines rushing past helps nobody.
      const far = Math.abs(target - pos) > h;
      pos = still || far ? target : pos + (target - pos) * (1 - Math.exp(-dt / EASE_SECONDS));
      if (Math.abs(pos - left) >= 0.1) {
        el.scrollTop = pos;
        left = el.scrollTop;
      }
    };
    el.addEventListener("wheel", hand, { passive: true });
    el.addEventListener("touchmove", hand, { passive: true });
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("wheel", hand);
      el.removeEventListener("touchmove", hand);
    };
  }, [scroller, track]);
}
