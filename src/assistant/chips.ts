/**
 * What Ask offers to do where the person is (docs/roadmap/ASSISTANT_NEXT.md,
 * section 7), worked out by plain code from the open library: the model runs
 * only when one is tapped.
 */

import { leftover } from "@/assistant/libraryReport";
import type { Turn } from "@/assistant/thread";
import type { Whereabouts } from "@/assistant/conversation";
import type { LibrarySource } from "@/library/source";
import { unknownOrderTags } from "@/lib/slideSequence";
import { isoDate, nextServiceDate, serviceDateName } from "@/lib/setlistName";

export interface Chip {
  /** What the button says. */
  label: string;
  /** What's asked when it's tapped. */
  ask: string;
}

const MOST = 3;
/** How long the last request still says what comes next. */
const FOLLOWS_MS = 3 * 60 * 60_000;

export type LastTurn = Pick<Turn, "asked" | "at" | "steps" | "checked" | "failed" | "undo">;

const readyAsk = (name: string) => `Is "${name}" ready for the band? Check every song has chords and a key.`;
const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What to offer: what follows from the last request first, then what fits
 * where the person is. Never the one just used. */
export async function chipsFor(library: LibrarySource, where: Whereabouts, last?: LastTurn, now = new Date()): Promise<Chip[]> {
  const recent = last && !last.failed && now.getTime() - last.at < FOLLOWS_MS ? last : undefined;
  const chips = [...(recent ? await following(library, where, recent) : []), ...(await fitting(library, where, now))];
  const seen = new Set<string>();
  return chips
    .filter((c) => {
      // (One "Is … ready?" at a time: the service in hand's.)
      const kind = c.ask.startsWith('Is "') ? "ready" : c.label;
      if (seen.has(kind)) return false;
      seen.add(kind);
      return !(recent && ((c.ask === recent.asked && c.ask !== SUGGEST) || (recent.checked && c.ask === CHECK)));
    })
    .slice(0, MOST);
}

/** The step after the last request: is the service it made ready, the sheets
 * that one is missing, or fixing what a library check found. */
async function following(library: LibrarySource, where: Whereabouts, last: LastTurn): Promise<Chip[]> {
  const perms = await library.getPermissions();
  if (last.checked) {
    if (!perms.editSongs) return [];
    const songs = await library.listSongs();
    const words = songs.filter((s) => leftover(s.body_text)).length;
    const orders = songs.filter((s) => s.slide_order && unknownOrderTags(s.slide_order, s.body_text).length).length;
    return [
      ...(words ? [{ label: `Fix the words of ${some(words, "song")}`, ask: "Fix every song whose words a bad import left broken: split words, stray symbols, chords in the words. Don't change what's sung." }] : []),
      ...(orders ? [{ label: `Fix ${some(orders, "slide order")}`, ask: "Fix every slide order that names a section its song doesn't have." }] : []),
    ];
  }
  if (!perms.editServices) return [];
  const asked = /^Is "(.+)" ready for the band\?/.exec(last.asked)?.[1];
  if (asked) {
    const one = (await library.listSetlists()).find((s) => s.name === asked);
    const bare = one && perms.editSongs ? await withoutChords(library, one.id) : 0;
    // (With that service open, its own button says so.)
    return bare && one!.id !== where.serviceId ? [{ label: `Add ${some(bare, "missing sheet")}`, ask: `Ask me for the chord sheets missing from "${asked}".` }] : [];
  }
  const ids = [...new Set(last.steps.flatMap((s) => (s.link?.kind === "service" && !s.failed ? [s.link.id] : [])))];
  if (ids.length !== 1 || last.undo?.undone) return [];
  const made = await library.getSetlist(ids[0]!);
  return made?.items.some((i) => i.song) ? [{ label: `Is ${made.name} ready?`, ask: readyAsk(made.name) }] : [];
}

async function withoutChords(library: LibrarySource, serviceId: string): Promise<number> {
  const [set, charts] = await Promise.all([library.getSetlist(serviceId), library.listChartMeta()]);
  return new Set((set?.items ?? []).filter((i) => i.song && !charts[i.song.id]?.has_chords).map((i) => i.song!.id)).size;
}

const SUGGEST = "Suggest three songs from the library that would fit at the end of this service, by key, tempo and theme, that we haven't sung lately. Don't add one yet.";
/** Opens a conversation, never a finished set: choosing the songs is the
 * leader's part (docs/roadmap/ASSISTANT_PHILOSOPHY.md). */
const PLAN = "Show me a few songs we like but haven't sung in a few weeks, and ask if there's a theme or a scripture to find songs for. I'll choose the songs.";
const CHECK = "What in the library needs attention? Just tell me, don't change anything yet.";

async function fitting(library: LibrarySource, where: Whereabouts, now: Date): Promise<Chip[]> {
  const chips: Chip[] = [];
  const perms = await library.getPermissions();
  if (where.songId) {
    if (!perms.editSongs) return [];
    const song = await library.getSong(where.songId);
    if (song && leftover(song.body_text)) chips.push({ label: "Tidy up the words", ask: "Tidy up this song's words: split words, stray symbols and anything else a bad import left. Don't change what's sung." });
    if (song && !song.slide_order && (song.body_text.match(/^[ \t]*\[(?:chorus|c)[ \t]*\d*\]/gim) ?? []).length === 1) chips.push({ label: "Set the order it's sung in", ask: "Set this song's slide order to the usual way it's sung, with the chorus after each verse." });
    return chips;
  }
  if (!perms.editServices) return [];
  if (where.serviceId) {
    const set = await library.getSetlist(where.serviceId);
    if (!set) return [];
    const songs = set.items.filter((i) => i.song && (i.kind ?? "song") === "song");
    if (!songs.length) return [{ label: "Plan this service", ask: `Help me plan this service. ${PLAN}` }];
    const bare = await withoutChords(library, where.serviceId);
    if (bare) chips.push({ label: `${some(bare, "song")} without chords`, ask: `Which songs in this service have no chords?${perms.editSongs ? " Ask me for their sheets." : ""}` });
    chips.push({ label: "Suggest songs", ask: SUGGEST });
    return chips;
  }
  const services = await library.listSetlists();
  const next = nextServiceDate(now);
  if (services.length && !services.some((s) => s.service_date === next)) {
    chips.push({ label: `Plan ${serviceDateName(next)}`, ask: `Help me plan ${serviceDateName(next)}. ${PLAN}` });
  }
  const today = isoDate(now);
  const soon = services.filter((s) => s.service_date && s.service_date >= today).sort((a, b) => a.service_date!.localeCompare(b.service_date!))[0];
  if (soon && soon.song_count !== 0) chips.push({ label: `Is ${soon.name} ready?`, ask: readyAsk(soon.name) });
  if (perms.editSongs) chips.push({ label: "Check the library", ask: CHECK });
  return chips;
}
