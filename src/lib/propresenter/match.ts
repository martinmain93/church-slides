/**
 * Which slide of the service the words on ProPresenter's screen are, so the
 * band's charts can follow it. The two programs split a song differently, and
 * a word or two may differ, so it goes by pairs of words: how much of
 * ProPresenter's slide is somewhere in a part of one of our songs. Measured in
 * docs/done/PROPRESENTER_AND_BAND_CHARTS.md.
 */

import type { ParsedSlide } from "@/lib/parseSong";
import type { ItemKind } from "@/lib/serviceItems";

/** How much of ProPresenter's slide has to be in a part. */
const ENOUGH = 0.6;

export interface Place {
  itemIdx: number;
  slideIdx: number;
}

interface Item {
  kind?: ItemKind;
  slides: ParsedSlide[];
}

function pairs(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .normalize("NFC")
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
  return new Set(words.slice(1).map((w, i) => `${words[i]} ${w}`));
}

/** How much of `a` is in `b`. */
function share(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const p of a) if (b.has(p)) n++;
  return a.size ? n / a.size : 0;
}

/** Slides of the same part, one after another: a part as it's sung. */
function parts(slides: ParsedSlide[]): { from: number; to: number }[] {
  const out: { from: number; to: number; key: string }[] = [];
  slides.forEach((s, i) => {
    if (!s.lyrics.trim()) return;
    const key = `${s.section.type}:${s.section.number}`;
    const last = out[out.length - 1];
    if (last && last.to === i - 1 && last.key === key) last.to = i;
    else out.push({ from: i, to: i, key });
  });
  return out;
}

/**
 * The place in the service, or null when the words aren't one of its songs (a
 * notice, the sermon). A repeated part is the next one on from `here`.
 */
export function placeOf(text: string, items: Item[], here: Place): Place | null {
  const said = pairs(text);
  // Three words or more: a title such as "Welcome home" could be anything.
  if (said.size < 2) return null;
  let best: { score: number; away: number; place: Place } | null = null;
  items.forEach((item, itemIdx) => {
    if (item.kind && item.kind !== "song") return;
    const runs = parts(item.slides);
    const at = itemIdx === here.itemIdx ? runs.findIndex((r) => here.slideIdx <= r.to) : -1;
    runs.forEach((run, i) => {
      const slides = item.slides.slice(run.from, run.to + 1);
      const score = Math.round(share(said, pairs(slides.map((s) => s.lyrics).join("\n"))) * 10) / 10;
      if (score < ENOUGH) return;
      // How far on from here, with going back further than going on.
      let away: number;
      if (itemIdx !== here.itemIdx) away = 1000 * (1 + Math.abs(itemIdx - here.itemIdx)) + i;
      else if (at < 0) away = 500 - i;
      else away = i >= at ? i - at : 500 + at - i;
      if (best && (best.score > score || (best.score === score && best.away <= away))) return;
      best = { score, away, place: { itemIdx, slideIdx: run.from + slideIn(said, slides) } };
    });
  });
  return best && (best as { place: Place }).place;
}

/** The first of a part's slides that's on ProPresenter's: it may show the
 * whole part at once, or less than one of ours. */
function slideIn(said: Set<string>, slides: ParsedSlide[]): number {
  const both = slides.map((s) => {
    const ours = pairs(s.lyrics);
    return Math.max(share(said, ours), share(ours, said));
  });
  const first = both.findIndex((n) => n >= ENOUGH);
  if (first >= 0) return first;
  return Math.max(0, both.indexOf(Math.max(...both)));
}
