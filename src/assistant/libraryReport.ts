/**
 * What in the library needs attention, worked out by plain code
 * (docs/roadmap/ASSISTANT_NEXT.md, section 4): the model then reads only the
 * songs that need judging, not all of them. A day's AI allowance wouldn't
 * cover reading a whole library.
 */

import { copyHints, titleKey } from "@/core/songCopies";
import type { SongRow } from "@/core/library";
import type { LibrarySource } from "@/library/source";
import { parseSong } from "@/lib/parseSong";
import { unknownOrderTags } from "@/lib/slideSequence";

export const CHECKS = {
  no_words: "Songs with no words",
  no_chords: "Songs without a chord chart",
  no_key: "Songs with chords but no key",
  same_title: "Songs that share a title (perhaps duplicates)",
  order: "Slide orders naming a section the song doesn't have",
  leftovers: "Words that look like a bad import (split words, chords in the words, \"x2\", stray symbols)",
  no_sections: "Songs with no section labels",
  long_slides: "Songs with a slide of more than 6 lines",
} as const;
export type Check = keyof typeof CHECKS;

interface Found {
  id: string;
  title: string;
  detail?: string;
}

/** The first thing in a song's words that an import left behind. */
export function leftover(body: string): string | null {
  // One dash can be how the line is written ("Holy - forever"); a bad import
  // splits words all through.
  const splits = (body.match(/\p{L} +- +\p{Ll}|\p{L}-[ \t]*$/gmu) ?? []).length;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^\[[^\]]*\]$/.test(line)) continue;
    if (
      /\$\d|\uFFFD|&(?:amp|nbsp|quot|#\d+);|<\/?\w+>/.test(line) ||
      (splits > 1 && /\p{L} +- +\p{Ll}|\p{L}-$/u.test(line)) ||
      /(?:^|[\s(])(?:x ?\d|\d ?x)\)?$/i.test(line) ||
      /\(repeat\)/i.test(line) ||
      /\[[A-G][#b]?[^\]\s]{0,6}\]/.test(line) ||
      /\|.*\|/.test(line)
    ) {
      return line.slice(0, 80);
    }
  }
  return null;
}

/** Every check over every song. */
export async function checkLibrary(library: LibrarySource): Promise<{ songs: number; found: Record<Check, Found[]> }> {
  const [songs, charts] = await Promise.all([library.listSongs(), library.listChartMeta()]);
  const found = Object.fromEntries(Object.keys(CHECKS).map((k) => [k, [] as Found[]])) as Record<Check, Found[]>;
  const titles = new Map<string, SongRow[]>();
  const hints = copyHints(songs);
  for (const s of songs) {
    const at = (check: Check, detail?: string) => found[check].push({ id: s.id, title: s.title, ...(detail ? { detail } : {}) });
    const chart = charts[s.id];
    if (!chart || chart.has_chords === false) at("no_chords");
    else if (!chart.key) at("no_key");
    const key = titleKey(s.title);
    if (key) titles.set(key, [...(titles.get(key) ?? []), s]);
    if (!s.body_text.trim()) {
      at("no_words");
      continue;
    }
    if (s.slide_order) {
      const unknown = unknownOrderTags(s.slide_order, s.body_text);
      if (unknown.length) at("order", unknown.join(", "));
    }
    const left = leftover(s.body_text);
    if (left) at("leftovers", left);
    if (!/^[ \t]*\[[^\]\n]+\][ \t]*$/m.test(s.body_text)) at("no_sections");
    const longest = Math.max(0, ...parseSong(s.body_text).slides.map((x) => x.lyrics.split("\n").filter((l) => l.trim()).length));
    if (longest > 6) at("long_slides", `${longest} lines`);
  }
  for (const group of titles.values()) {
    if (group.length > 1) for (const s of group) found.same_title.push({ id: s.id, title: s.title, detail: hints.get(s.id) ?? "same writer and words" });
  }
  return { songs: songs.length, found };
}

/** The report as the model reads it: counts for everything, and the songs
 * for one check at a time (or a few of each). */
export async function libraryReport(library: LibrarySource, args: { check?: unknown; offset?: unknown }): Promise<string> {
  const { songs, found } = await checkLibrary(library);
  const one = typeof args.check === "string" && args.check in CHECKS ? (args.check as Check) : null;
  const offset = typeof args.offset === "number" && args.offset > 0 ? Math.floor(args.offset) : 0;
  const line = (f: Found) => `- ${f.id}: ${f.title}${f.detail ? ` (${f.detail})` : ""}`;
  if (one) {
    const all = found[one];
    const page = all.slice(offset, offset + 80);
    const more = all.length - offset - page.length;
    return [`${CHECKS[one]}: ${all.length} of ${songs} songs.`, ...page.map(line), ...(more > 0 ? [`(${more} more: offset ${offset + page.length})`] : [])].join("\n");
  }
  return [
    `Checked all ${songs} songs.`,
    ...(Object.keys(CHECKS) as Check[]).flatMap((k) => [`${CHECKS[k]} [${k}]: ${found[k].length}`, ...found[k].slice(0, 5).map(line), ...(found[k].length > 5 ? [`  (all of them: check "${k}")`] : [])]),
  ].join("\n");
}
