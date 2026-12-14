/**
 * Telling copies of a song apart (docs/roadmap/README.md, "Library and
 * setup"): two songs with the same title show what differs in brackets
 * wherever songs are listed, "Agnus Dei (Michael W. Smith)" and "Agnus Dei
 * (Holy, holy)". The stored title doesn't change.
 *
 * Each copy gets the first of these that no other copy shares: its first
 * writer, its chorus's first line, its first sung line. Copies nothing tells
 * apart get no hint. docs/server-protocol/song-copies-cases.json holds the
 * cases every client must agree on (the iPhone app's lists use the Rust copy,
 * crates/core/src/song_copies.rs).
 */

export interface CopySong {
  id: string;
  title: string;
  author?: string | null;
  body_text: string;
}

/** Longest hint, in characters, before it's cut at a word with "…". */
const MAX = 32;

/** Titles that count as the same: case, punctuation and spacing aside. */
export function titleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The first writer named: "Chris Tomlin, Ed Cash" → "Chris Tomlin". */
export function firstWriter(author: string | null | undefined): string | null {
  const first = (author ?? "").split(/\s*(?:[,;|&/]|\band\b)\s*/i)[0]?.trim() ?? "";
  return first || null;
}

/** A section's first line: the chorus's, or (no tag given) the first sung. */
export function firstLineOf(body: string, chorus: boolean): string | null {
  let inChorus = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    const tag = /^\[(.+)\]$/.exec(line);
    if (tag) {
      inChorus = /^(c|ch|chorus)\s*\d*$/i.test(tag[1]!.trim());
      continue;
    }
    if (!line || (chorus && !inChorus)) continue;
    return line;
  }
  return null;
}

/** Cut to `MAX` characters at a word, with "…"; trailing punctuation goes. */
export function shorten(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= MAX) return t.replace(/[\s,.;:!?-]+$/, "");
  const cut = t.slice(0, MAX + 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > MAX / 2 ? cut.slice(0, at) : t.slice(0, MAX)).replace(/[\s,.;:!?-]+$/, "")}…`;
}

const same = (a: string, b: string) => titleKey(a) === titleKey(b);

/** The hint for each song that shares its title with another; songs with a
 * title of their own aren't in the map. */
export function copyHints(songs: readonly CopySong[]): Map<string, string> {
  const groups = new Map<string, CopySong[]>();
  for (const s of songs) {
    const k = titleKey(s.title);
    if (!k) continue;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const hints = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const ways: ((s: CopySong) => string | null)[] = [
      (s) => firstWriter(s.author),
      (s) => firstLineOf(s.body_text, true),
      (s) => firstLineOf(s.body_text, false),
    ];
    const values = ways.map((way) => group.map(way));
    group.forEach((song, i) => {
      for (const v of values) {
        const mine = v[i];
        if (mine && v.every((other, j) => j === i || !other || !same(other, mine))) {
          hints.set(song.id, shorten(mine));
          return;
        }
      }
    });
  }
  return hints;
}

/** A song's title as lists show it: with its hint, if it has one. */
export function titleWithHint(title: string, hint: string | null | undefined): string {
  return hint ? `${title} (${hint})` : title;
}
