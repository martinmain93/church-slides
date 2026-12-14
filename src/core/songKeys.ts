/**
 * Song keys (docs/roadmap/SONG_KEYS.md): the key a team usually plays a song
 * in, the keys it's been played in, and the keys that work for its leaders.
 *
 * The same rules as the desktop and phone (`crates/core/src/song_keys.rs`);
 * both test against `docs/server-protocol/song-keys-cases.json`. Kept free of
 * other imports so the server can copy it as it copies `records.ts`.
 */

/** How many of a song's most recent keyed services decide its usual key. */
export const USUAL_KEY_SERVICES = 5;

/** One service's key for a song (null: not known), newest first in a history. */
export interface KeyHistoryEntry {
  key: string | null;
  at: number;
}

export interface PlayedKey {
  /** As it was last written ("Bb", "F#m"). */
  key: string;
  /** How many services played it in this key. */
  count: number;
  /** When the last of them started (unix ms). */
  last_at: number;
}

/** What the library knows about one song's keys. */
export interface SongKeys {
  usual_key: string | null;
  played: PlayedKey[];
  /** Keys that work, as stored ("G-Bb", "A"), or null. */
  key_range: string | null;
  /** The key its chords are written in, or null without a chart. */
  written_key: string | null;
}

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "C", "Bb", "F#", "Ebm", "C#m": a key the band screens can transpose to. */
export function isKeyName(k: string): boolean {
  return /^[A-G](#|b)?m?$/.test(k);
}

/** A key's identity whatever its spelling: "A#" and "Bb" are one key. */
function identity(key: string): string | null {
  const m = /^([A-G])([#♯b♭]?)(.*)$/.exec(key.trim());
  if (!m) return null;
  const acc = m[2] === "#" || m[2] === "♯" ? 1 : m[2] ? -1 : 0;
  const rest = m[3]!;
  const minor = (rest.startsWith("m") && !rest.startsWith("maj")) || rest.startsWith("min") || rest.startsWith("-");
  return `${(LETTER_PC[m[1]!]! + acc + 12) % 12}${minor ? "m" : ""}`;
}

function rootOf(key: string): number | null {
  const id = identity(key);
  return id === null ? null : parseInt(id, 10);
}

/** The usual key from a song's history (newest first), else the written key. */
export function usualKey(history: KeyHistoryEntry[], written: string | null): string | null {
  const keyed: { key: string; id: string }[] = [];
  for (const h of history) {
    if (keyed.length === USUAL_KEY_SERVICES) break;
    const id = h.key ? identity(h.key) : null;
    if (id !== null) keyed.push({ key: h.key!.trim(), id });
  }
  if (keyed.length === 0) return written?.trim() || null;
  const counts = new Map<string, number>();
  for (const k of keyed) counts.set(k.id, (counts.get(k.id) ?? 0) + 1);
  const most = Math.max(...counts.values());
  // Newest first, so the first with the top count is the most recent of a tie.
  return keyed.find((k) => counts.get(k.id) === most)!.key;
}

/** Every key in a history, most used first (a tie: the most recent). */
export function playedKeys(history: KeyHistoryEntry[]): PlayedKey[] {
  const out: (PlayedKey & { id: string })[] = [];
  for (const h of history) {
    const key = h.key?.trim();
    const id = key ? identity(key) : null;
    if (!key || id === null) continue;
    const seen = out.find((p) => p.id === id);
    if (seen) seen.count += 1;
    else out.push({ key, count: 1, last_at: h.at, id });
  }
  return out
    .sort((a, b) => b.count - a.count || b.last_at - a.last_at)
    .map(({ key, count, last_at }) => ({ key, count, last_at }));
}

/** Keys that work: low to high, going up. One key alone is low === high. */
export interface KeyRange {
  low: string;
  high: string;
}

/** "G-Bb", "G–Bb", "G to Bb" or "A"; null for anything else. */
export function parseKeyRange(s: string | null | undefined): KeyRange | null {
  const parts = (s ?? "")
    .trim()
    .split(/\s*(?:[-–—]|\bto\b)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 1 || parts.length > 2) return null;
  const [low, high = parts[0]!] = parts as [string, string?];
  if (!isKeyName(low) || !isKeyName(high)) return null;
  return { low, high };
}

/** As stored: "G-Bb", or "A" for one key. */
export function storedKeyRange(r: KeyRange): string {
  return identity(r.low) === identity(r.high) ? r.low : `${r.low}-${r.high}`;
}

/** Whether a key is in the range, going up from low (only the root counts). */
export function keyRangeHolds(r: KeyRange, key: string): boolean {
  const [k, lo, hi] = [rootOf(key), rootOf(r.low), rootOf(r.high)];
  if (k === null || lo === null || hi === null) return false;
  return (k - lo + 12) % 12 <= (hi - lo + 12) % 12;
}

/** A service record's key for a song (its `keys` map), or null. */
export function serviceKey(fields: Record<string, unknown>, songId: string): string | null {
  const keys = fields.keys;
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) return null;
  const k = (keys as Record<string, unknown>)[songId];
  return typeof k === "string" && k.trim() ? k : null;
}

/** Each song's history, newest first, from service records (`{setlist_id,
 * started_at, songs, keys}`). Services without a key for a song still count
 * as having played it, with a null key. */
export function keyHistories(services: Record<string, unknown>[]): Map<string, KeyHistoryEntry[]> {
  const out = new Map<string, KeyHistoryEntry[]>();
  const sorted = [...services].sort((a, b) => Number(b.started_at ?? 0) - Number(a.started_at ?? 0));
  for (const s of sorted) {
    const songs = Array.isArray(s.songs) ? s.songs.filter((x): x is string => typeof x === "string") : [];
    for (const id of songs) {
      const list = out.get(id) ?? [];
      list.push({ key: serviceKey(s, id), at: Number(s.started_at ?? 0) });
      out.set(id, list);
    }
  }
  return out;
}

/** The key to fill in when a song is added to a service: its usual key, but
 * only when services chose it (a chart's written key needs no filling in). */
export function keyToFill(history: KeyHistoryEntry[] | undefined): string | null {
  if (!history?.some((h) => h.key && identity(h.key) !== null)) return null;
  return usualKey(history, null);
}
