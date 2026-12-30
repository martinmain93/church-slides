/**
 * Which slide of the service the words on ProPresenter's screen are, and which
 * of its slides is ours, so the two can keep in step. The two programs split a song differently, and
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

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFC")
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
}

/** Too few words to know a song by: a picture, "Amen", "Welcome home". */
export function saysLittle(text: string): boolean {
  return wordsOf(text).length < 3;
}

function pairs(text: string): Set<string> {
  const words = wordsOf(text);
  return new Set(words.slice(1).map((w, i) => `${words[i]} ${w}`));
}

/** How much of `a` is in `b`. */
function share(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const p of a) if (b.has(p)) n++;
  return a.size ? n / a.size : 0;
}

function sameLittle(a: string, b: string): boolean {
  const said = wordsOf(a).join(" ");
  return said !== "" && said === wordsOf(b).join(" ");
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
 * notice, the sermon). Of a part sung more than once, the time `next` comes
 * after it, else the next one on from `here`.
 */
export function placeOf(text: string, items: Item[], here: Place, next = ""): Place | null {
  const said = pairs(text);
  if (saysLittle(text)) {
    // "Hallelujah" is known only inside the song we're on, and only whole.
    const slides = items[here.itemIdx]?.slides ?? [];
    const is = (i: number) => sameLittle(text, slides[i]!.lyrics);
    const on = slides.findIndex((_, i) => i >= here.slideIdx && is(i));
    const slideIdx = on >= 0 ? on : slides.findIndex((_, i) => is(i));
    return slideIdx < 0 ? null : { itemIdx: here.itemIdx, slideIdx };
  }
  if (said.size < 2) return null;
  const then = pairs(next);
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
      const after = item.slides.slice(run.from, (runs[i + 1] ?? run).to + 1);
      const follows = share(then, pairs(after.map((s) => s.lyrics).join("\n"))) >= ENOUGH;
      if (itemIdx !== here.itemIdx) away = 1000 * (1 + Math.abs(itemIdx - here.itemIdx)) + i;
      else if (at < 0) away = 500 - i;
      else away = i >= at ? i - at : 500 + at - i;
      if (then.size > 0 && !follows) away += 1e6;
      if (best && (best.score > score || (best.score === score && best.away <= away))) return;
      best = { score, away, place: { itemIdx, slideIdx: run.from + slideIn(said, slides) } };
    });
  });
  return best && (best as { place: Place }).place;
}

/** Whether these are the same words, whichever has more of them on a slide. */
export function sameWords(a: string, b: string): boolean {
  const [x, y] = [pairs(a), pairs(b)];
  return Math.max(share(x, y), share(y, x)) >= ENOUGH;
}

/** ProPresenter's playlist (`propresenter_playlist`). */
export interface Playlist {
  id: string;
  items: { index: number; slides: string[] }[];
  /** The item and slide that are up. */
  at: [item: number, slide: number] | null;
}

export interface Cue {
  item: number;
  slide: number;
  text: string;
}

/**
 * ProPresenter's slide for one of ours, or null when it hasn't got one. The one
 * with most of our words; or, where it splits the song smaller, the first with
 * nothing but our words. Of a part sung more than once, the time our `next`
 * comes after it, else the next one on.
 */
export function cueOf(lyrics: string, list: Playlist, next = ""): Cue | null {
  const ours = pairs(lyrics);
  const then = pairs(next);
  if (saysLittle(lyrics)) {
    const [item, from] = list.at ?? [-1, 0];
    const slides = list.items.find((i) => i.index === item)?.slides ?? [];
    const on = slides.findIndex((text, i) => i >= from && sameLittle(lyrics, text));
    const slide = on >= 0 ? on : slides.findIndex((text) => sameLittle(lyrics, text));
    return slide < 0 ? null : { item, slide, text: slides[slide]! };
  }
  if (ours.size < 2) return null;
  const cues = list.items.flatMap((i) => i.slides.map((text, slide) => ({ item: i.index, slide, text, words: pairs(text) })));
  const at = list.at ? cues.findIndex((c) => c.item === list.at![0] && c.slide === list.at![1]) : -1;
  const best = (score: (words: Set<string>) => number): Cue | null => {
    let top: { score: number; away: number; cue: Cue } | null = null;
    cues.forEach(({ words, ...cue }, i) => {
      const s = Math.round(score(words) * 10) / 10;
      const after = cues[i + 1]?.item === cue.item ? cues[i + 1]!.text : "";
      const follows = share(then, pairs(`${cue.text}\n${after}`)) >= ENOUGH;
      const away = (i >= at ? i - at : cues.length + at - i) + (then.size > 0 && !follows ? 1e6 : 0);
      if (s >= ENOUGH && (!top || s > top.score || (s === top.score && away < top.away))) top = { score: s, away, cue };
    });
    return top && (top as { cue: Cue }).cue;
  };
  return best((w) => share(ours, w)) ?? best((w) => (w.size < 2 ? 0 : share(w, ours)));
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

/** The songs ProPresenter's playlist hasn't got: fewer than half of their
 * slides are there. */
export function missingFrom<T extends Item>(items: T[], list: Playlist): T[] {
  return items.filter((item) => {
    const words = [...new Set(item.slides.map((s) => s.lyrics))].filter((l) => !saysLittle(l));
    return words.length > 0 && words.filter((l) => cueOf(l, list)).length < words.length / 2;
  });
}
