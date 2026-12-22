/**
 * The web app's library: an organization's records kept in this browser and
 * synced with the server (`store.ts`, `sync.ts`). It behaves like the
 * desktop's (`src-tauri/src/setlists.rs`, `db.rs`) so a service planned here
 * arrives on the slides computer as it was made.
 */

import { newId } from "@/core/ids";
import { keyHistories, keyToFill, parseKeyRange, playedKeys, storedKeyRange, usualKey } from "@/core/songKeys";
import { rolePermissions } from "@/core/roles";
import type { ChartImportItem, ChartImportSummary, ChartMetaRow, NewSongInput, ReadingRow, ServiceRow, SetlistDetail, SetlistItemRow, SetlistRow, SongChart, SongRow } from "@/core/library";
import {
  changedFields,
  readingFromRecord,
  readingToFields,
  setlistFromRecord,
  setlistToFields,
  songFromRecord,
  songToFields,
  type Fields,
} from "@/core/records";
import { chartHasChords, type ChordChart } from "@/lib/chords/chart";
import { itemTitle, readingSlides, textSlides } from "@/lib/serviceItemContent";
import { withServiceItems } from "@/lib/serviceItems";
import { DEFAULT_LOOK, parseLook, type DisplayLook } from "@/lib/look";
import { titleTier } from "@/lib/smartSearch/search";
import { isoDate } from "@/lib/setlistName";
import type { LibrarySource, ServiceItemKind } from "@/library/source";
import type { RecordStore } from "@/library/web/store";

export interface WebLibrary extends LibrarySource {
  /** The record store underneath (tests, and the sync loop). */
  readonly store: RecordStore;
}

// "Psalm 9" before "Psalm 24": numbers in titles sort as numbers.
const byTitle = (a: { title: string }, b: { title: string }) =>
  a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });

/** Whether a stored chart has chords; one that isn't shaped right has none. */
function hasChords(chart: { sections?: unknown }): boolean {
  try {
    return Array.isArray(chart.sections) && chartHasChords(chart as ChordChart);
  } catch {
    return false;
  }
}

export function webLibrary(
  store: RecordStore,
  hooks: { changedHere: () => void; onChange: (listener: () => void) => () => void },
  /** The signed-in person's role in this organization. */
  role = "owner",
): WebLibrary {
  const here = new Set<() => void>();
  /** Each song's chart as last read, for lists: a big library has a lot of them. */
  const readCharts = new Map<string, { json: string; meta: ChartMetaRow }>();
  const notify = () => {
    hooks.changedHere();
    for (const l of here) l();
  };

  // The version each song handed out was read at, so a save from an editor
  // opened on it says what it was made on.
  const versions = new WeakMap<SongRow, number>();
  const song = (id: string): SongRow | null => {
    const f = store.get("song", id);
    if (!f) return null;
    const row = songFromRecord(id, f);
    versions.set(row, store.version("song", id));
    return row;
  };

  const setlist = (id: string) => {
    const f = store.get("setlist", id);
    return f ? setlistFromRecord(id, f) : null;
  };

  const saveSetlist = async (s: SetlistRow, items: SetlistItemRow[]) => {
    const renumbered = items.map((i, position) => ({ ...i, position }));
    await store.write("setlist", s.id, setlistToFields(s, renumbered, store.get("setlist", s.id) ?? {}));
    notify();
  };

  /** Change only the given fields of a setlist. */
  const patchSetlist = async (id: string, fields: Fields) => {
    const now = store.get("setlist", id);
    if (!now) throw new Error("That service is gone.");
    await store.write("setlist", id, { ...now, ...fields });
    notify();
  };

  /** Change one setlist's items. */
  const editItems = async (setlistId: string, edit: (items: SetlistItemRow[]) => SetlistItemRow[]) => {
    const s = setlist(setlistId);
    if (!s) throw new Error("That service is gone.");
    await saveSetlist(s.setlist, edit([...s.items]));
  };

  const look = (field: "display" | "scripture"): DisplayLook | null => {
    const v = store.get("look", "default")?.[field];
    return parseLook(typeof v === "string" ? v : null);
  };

  return {
    store,
    getPermissions: async () => rolePermissions(role),

    // --- Songs ------------------------------------------------------------------

    async listSongs(sort = "alphabetical") {
      const songs = store
        .all("song")
        .map(([id]) => song(id)!)
        .sort(byTitle);
      if (sort === "recently_edited") return songs.sort((a, b) => b.updated_at - a.updated_at);
      if (sort === "recently_added") return songs.sort((a, b) => b.created_at - a.created_at || byTitle(a, b));
      if (sort === "popular") {
        // As the desktop counts use: every time a song is in a service, so
        // a song sung twice in one service counts twice. Ties stay A to Z.
        const uses = new Map<string, number>();
        for (const [id, f] of store.all("setlist")) {
          for (const { song_id } of setlistFromRecord(id, f).items) {
            if (song_id) uses.set(song_id, (uses.get(song_id) ?? 0) + 1);
          }
        }
        return songs.sort((a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0));
      }
      return songs;
    },

    async getSong(id) {
      return song(id);
    },

    async createSong(input: NewSongInput) {
      const id = newId("song");
      const now = Date.now();
      await store.write("song", id, songToFields(songInput(input, now, now)));
      notify();
      return id;
    },

    async updateSong(id, input, opened) {
      const before = store.get("song", id);
      if (!before) throw new Error("That song is gone.");
      const old = songFromRecord(id, before);
      const wanted = songToFields(songInput(input, old.created_at, Date.now()), before);
      if (!opened) {
        await store.write("song", id, wanted);
      } else {
        // Only what this editor changed since it opened; a field changed
        // meanwhile on another device and left alone here stays theirs.
        const was = songToFields(opened, before);
        const changed = changedFields("song", wanted, was);
        delete changed.updated_at;
        if (Object.keys(changed).length === 0) return;
        await store.write("song", id, { ...before, ...changed, updated_at: wanted.updated_at }, versions.get(opened));
      }
      notify();
    },

    async deleteSong(id) {
      // As on the desktop: it comes out of every service that has it.
      for (const [setlistId, f] of store.all("setlist")) {
        if (!Array.isArray(f.refs) || !(f.refs as string[]).includes(`song:${id}`)) continue;
        await editItems(setlistId, (items) => items.filter((i) => i.song_id !== id));
      }
      await store.write("song", id, null);
      notify();
    },

    async getChart(songId): Promise<SongChart | null> {
      const chart = store.get("song", songId)?.chart as Fields | undefined;
      if (!chart || typeof chart.chart_json !== "string") return null;
      return { chart_json: chart.chart_json, original_key: typeof chart.original_key === "string" ? chart.original_key : null };
    },

    async saveChart(songId, chart) {
      const before = store.get("song", songId);
      if (!before) throw new Error("That song is gone.");
      const { chart: _old, ...rest } = before;
      await store.write("song", songId, chart ? { ...rest, chart: chartRecord(chart.chart_json, chart.original_key, "editor") } : rest);
      notify();
    },

    async importCharts(items: ChartImportItem[]): Promise<ChartImportSummary> {
      const summary: ChartImportSummary = { songs_created: 0, charts_attached: 0, song_ids: [] };
      // Every item checked before anything is written, as the desktop does
      // it all in one transaction.
      for (const item of items) {
        if (item.existing_song_id ? !store.get("song", item.existing_song_id) : !item.song) {
          throw new Error(item.existing_song_id ? `No song with id ${item.existing_song_id}` : "An import item has neither a song nor a song to add it to.");
        }
      }
      // Worked out first, then stored in one go: all of the import or none.
      // Two files for one song: the later builds on the earlier.
      const out = new Map<string, Fields>();
      for (const item of items) {
        const chart = chartRecord(item.chart_json, item.original_key, item.source_format);
        const now = Date.now();
        if (item.existing_song_id) {
          const id = item.existing_song_id;
          const f: Fields = { ...(out.get(id) ?? store.get("song", id)!), chart };
          // Credits only where the song has none.
          for (const k of ["ccli", "author", "copyright"] as const) {
            const have = typeof f[k] === "string" ? (f[k] as string).trim() : "";
            const fill = item.fill_metadata?.[k];
            if (!have && fill) f[k] = fill;
          }
          // Sections named from the chart, unless the words changed meanwhile.
          if (item.relabel && f.body_text === item.relabel.previous_body) {
            f.body_text = item.relabel.body_text;
            f.slide_order = item.relabel.slide_order;
            f.updated_at = now;
          }
          out.set(id, f);
          summary.charts_attached += 1;
          summary.song_ids.push(id);
        } else {
          const id = newId("song");
          out.set(id, { ...songToFields(songInput(item.song!, now, now)), chart });
          summary.songs_created += 1;
          summary.song_ids.push(id);
        }
      }
      await store.writeMany([...out].map(([id, fields]) => ({ type: "song" as const, id, fields })));
      notify();
      return summary;
    },

    async listChartKeys() {
      const keys: Record<string, string | null> = {};
      for (const [id, f] of store.all("song")) {
        const chart = f.chart as Fields | undefined;
        if (chart && typeof chart.chart_json === "string") {
          keys[id] = typeof chart.original_key === "string" ? chart.original_key : null;
        }
      }
      return keys;
    },

    async listUsualKeys() {
      const histories = keyHistories(store.all("service").map(([, f]) => f));
      const out: Record<string, string> = {};
      for (const [id, f] of store.all("song")) {
        const k = usualKey(histories.get(id) ?? [], writtenKey(f));
        if (k) out[id] = k;
      }
      return out;
    },

    async getSongKeys(songId) {
      const f = store.get("song", songId);
      if (!f) throw new Error("That song is gone.");
      const history = keyHistories(store.all("service").map(([, x]) => x)).get(songId) ?? [];
      const written = writtenKey(f);
      const range = typeof f.key_range === "string" && f.key_range.trim() ? f.key_range : null;
      return { usual_key: usualKey(history, written), played: playedKeys(history), key_range: range, written_key: written };
    },

    async setSongKeyRange(songId, range) {
      const before = store.get("song", songId);
      if (!before) throw new Error("That song is gone.");
      let stored: string | null = null;
      if (range?.trim()) {
        const r = parseKeyRange(range);
        if (!r) throw new Error(`"${range}" isn't a key range — use one like G-Bb, or one key like A`);
        stored = storedKeyRange(r);
      }
      const next: Fields = { ...before, updated_at: Date.now() };
      if (stored) next.key_range = stored;
      else delete next.key_range;
      await store.write("song", songId, next);
      notify();
    },

    async listChartMeta() {
      const meta: Record<string, ChartMetaRow> = {};
      for (const [id, f] of store.all("song")) {
        const chart = f.chart as Fields | undefined;
        if (!chart || typeof chart.chart_json !== "string") continue;
        const key = typeof chart.original_key === "string" ? chart.original_key : null;
        const read = readCharts.get(id);
        if (read?.json === chart.chart_json) {
          meta[id] = { ...read.meta, key };
          continue;
        }
        let parsed: { tempo?: unknown; time?: unknown; sections?: unknown } = {};
        try {
          const value: unknown = JSON.parse(chart.chart_json);
          if (value && typeof value === "object") parsed = value as typeof parsed;
        } catch {
          // A chart that doesn't read still has its key.
        }
        const tempo = Number(parsed.tempo);
        meta[id] = {
          key,
          tempo: parsed.tempo != null && Number.isFinite(tempo) ? tempo : null,
          time: typeof parsed.time === "string" ? parsed.time : null,
          has_chords: hasChords(parsed),
        };
        readCharts.set(id, { json: chart.chart_json, meta: meta[id] });
      }
      return meta;
    },

    // --- Search -------------------------------------------------------------------

    async searchSongs(query) {
      const terms = searchWords(query).map(stem);
      if (query.trim() === "") return store.all("song").map(([id]) => song(id)!).sort(byTitle);
      if (terms.length === 0) return [];
      // As the desktop ranks (its full-text index): every word must start a
      // word somewhere; the title counts most, then the credits, then the
      // words. Accents don't count, "praising" finds "praise" and "harbour"
      // finds "Harbor". Only when nothing matches as typed may a longer word
      // have one letter wrong ("amazng"): "light" finds the light songs, not
      // might, night and right.
      const songs = store.all("song").map(([id]) => {
        const s = song(id)!;
        const fields = [
          [searchWords(s.title), 10],
          [searchWords(`${s.author ?? ""} ${s.copyright ?? ""} ${s.ccli ?? ""}`), 5],
          [searchWords(s.body_text), 1],
        ] as const;
        return { s, fields };
      });
      const rank = (typos: boolean) => {
        const scored: [SongRow, number][] = [];
        for (const { s, fields } of songs) {
          let score = 0;
          let all = true;
          for (const t of terms) {
            const hit = fields.reduce((n, [words, weight]) => n + (words.some((w) => wordMatches(w, t, typos)) ? weight : 0), 0);
            if (hit === 0) all = false;
            score += hit;
          }
          if (all) scored.push([s, score]);
        }
        return scored;
      };
      const exact = rank(false);
      const scored = exact.length > 0 ? exact : rank(true);
      return scored
        .sort(([a, x], [b, y]) => titleTier(a.title, query) - titleTier(b.title, query) || y - x || byTitle(a, b))
        .map(([s]) => s);
    },

    async listRecentServices(limit): Promise<ServiceRow[]> {
      return store
        .all("service")
        .map(([id, f]) => ({
          id,
          setlist_id: String(f.setlist_id ?? ""),
          started_at: Number(f.started_at ?? 0),
          song_ids: Array.isArray(f.songs)
            ? (f.songs as unknown[])
                .map((x) => (typeof x === "string" ? x : (x as { song_id?: unknown } | null)?.song_id))
                .filter((x): x is string => typeof x === "string")
            : [],
        }))
        .sort((a, b) => b.started_at - a.started_at)
        .slice(0, limit);
    },

    async searchByMeaning() {
      // Needs the engine's index of the library, which lives on the slides computer.
      return { status: "unavailable" as const, hits: [] };
    },

    // --- Setlists -----------------------------------------------------------------

    async listSetlists() {
      return store
        .all("setlist")
        .map(([id, f]) => {
          const { setlist: s, items } = setlistFromRecord(id, f);
          // As the desktop lists them: a song item whose song is gone is left out.
          const shown = items.filter((i) => i.kind !== "song" || (i.song_id && store.get("song", i.song_id)));
          return {
            ...s,
            song_titles: shown.map((i) => itemTitle(i, i.song_id ? song(i.song_id) : null)),
            song_count: shown.filter((i) => i.kind === "song").length,
          };
        })
        .sort(newestFirst);
    },

    async getSetlist(id): Promise<SetlistDetail | null> {
      const s = setlist(id);
      if (!s) return null;
      const detail = { ...s.setlist, items: s.items.map((i) => ({ ...i, song: i.song_id ? song(i.song_id) : null })) };
      // Passages and text as song-shaped slides, cut to the library's text size, as on the desktop.
      return withServiceItems(detail, look("display") ?? DEFAULT_LOOK, "The slides computer fills in the verses.");
    },

    async createSetlist(name, serviceDate = null) {
      const id = newId("setlist");
      await saveSetlist({ id, name, service_date: serviceDate, created_at: Date.now(), last_used_at: null }, []);
      return id;
    },

    async renameSetlist(id, name) {
      await patchSetlist(id, { name });
    },

    async setServiceDate(id, serviceDate) {
      await patchSetlist(id, { service_date: serviceDate ?? undefined });
    },

    async deleteSetlist(id) {
      await store.write("setlist", id, null);
      notify();
    },

    async copySetlist(sourceId, name, serviceDate = null) {
      const s = setlist(sourceId);
      if (!s) throw new Error("That service is gone.");
      const id = newId("setlist");
      await saveSetlist(
        { id, name, service_date: serviceDate, created_at: Date.now(), last_used_at: null },
        s.items.map((i) => ({ ...i, id: newId("item"), setlist_id: id })),
      );
      return id;
    },

    async addSong(setlistId, songId) {
      if (!song(songId)) throw new Error("That song is gone.");
      const itemId = newId("item");
      // It comes in its usual key, so the band sees a key straight away.
      const key = keyToFill(keyHistories(store.all("service").map(([, f]) => f)).get(songId));
      await editItems(setlistId, (items) => [
        ...items,
        { id: itemId, setlist_id: setlistId, kind: "song", song_id: songId, position: items.length, slides_override: null, ...(key ? { song_key: key } : {}) },
      ]);
      return itemId;
    },

    async addServiceItem(setlistId, kind: ServiceItemKind, content, { afterItemId, slidesOverride } = {}) {
      const itemId = newId("item");
      const item: SetlistItemRow = {
        id: itemId,
        setlist_id: setlistId,
        kind,
        song_id: null,
        position: 0,
        ...itemContent(kind, content),
        ...(slidesOverride != null ? { slides_override: slidesOverride } : {}),
      };
      await editItems(setlistId, (items) => {
        // An item removed on another computer meanwhile: add at the end
        // rather than fail (the desktop's own list can't go stale like that).
        const at = afterItemId ? items.findIndex((i) => i.id === afterItemId) : -1;
        if (at < 0) return [...items, item];
        return [...items.slice(0, at + 1), item, ...items.slice(at + 1)];
      });
      return itemId;
    },

    async removeItem(setlistId, itemId) {
      await editItems(setlistId, (items) => items.filter((i) => i.id !== itemId));
    },

    async reorderItems(setlistId, itemIds) {
      await editItems(setlistId, (items) => {
        const byId = new Map(items.map((i) => [i.id, i]));
        const ordered = itemIds.map((id) => byId.get(id)).filter((i): i is SetlistItemRow => !!i);
        // Anything the caller didn't name (added elsewhere meanwhile) keeps its place at the end.
        return [...ordered, ...items.filter((i) => !itemIds.includes(i.id))];
      });
    },

    async setItemKey(setlistId, itemId, key) {
      await editItems(setlistId, (items) => items.map((i) => (i.id === itemId ? { ...i, song_key: key } : i)));
    },

    async setItemSlides(setlistId, itemId, slidesOverride) {
      await editItems(setlistId, (items) => items.map((i) => (i.id === itemId ? { ...i, slides_override: slidesOverride } : i)));
    },

    async setItemLook(setlistId, itemId, itemLook) {
      await editItems(setlistId, (items) => items.map((i) => (i.id === itemId ? { ...i, look: itemLook } : i)));
    },

    async setItemContent(setlistId, itemId, content, slidesOverride) {
      await editItems(setlistId, (items) =>
        items.map((i) =>
          i.id === itemId
            ? { ...i, content: JSON.stringify(content), ...(slidesOverride === undefined ? {} : { slides_override: slidesOverride }) }
            : i,
        ),
      );
    },

    // --- Look ---------------------------------------------------------------------

    async getLook() {
      return look("display") ?? DEFAULT_LOOK;
    },

    async getScriptureLook() {
      return look("scripture");
    },

    // --- Readings -----------------------------------------------------------------

    async listReadings(): Promise<ReadingRow[]> {
      return store
        .all("reading")
        .map(([id, f]) => readingFromRecord(id, f))
        .sort(byTitle);
    },

    async saveReading(title, bodyText) {
      const t = title.trim();
      if (!t) throw new Error("A reading needs a title.");
      const same = store.all("reading").find(([, f]) => String(f.title ?? "").toLowerCase() === t.toLowerCase());
      const now = Date.now();
      const id = same?.[0] ?? newId("reading");
      const created = same ? readingFromRecord(id, same[1]).created_at : now;
      await store.write("reading", id, readingToFields({ title: t, body_text: bodyText, created_at: created, updated_at: now }));
      notify();
      return id;
    },

    async deleteReading(id) {
      await store.write("reading", id, null);
      notify();
    },

    onChange(listener) {
      here.add(listener);
      const off = hooks.onChange(listener);
      return () => {
        here.delete(listener);
        off();
      };
    },
  };
}

/** Lower-case words, as the desktop's search index splits them. */
function searchWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/['’`]/g, "")
    // British spellings as American ones: "harbour" finds "Harbor".
    .replace(/our\b/g, "or")
    .replace(/our(?=s\b|ed\b|ing\b)/g, "or")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** A song's chart as its record holds it: the desktop's song_charts row,
 * which the slides computer applies when it syncs. */
function chartRecord(chartJson: string, originalKey: string | null, sourceFormat: string | null): Fields {
  return { chart_json: chartJson, original_key: originalKey, source_format: sourceFormat, updated_at: Date.now() };
}

/** Whether a word of a song matches a searched one: by how it starts, or,
 * for a word of five letters or more, with one letter wrong, missing or
 * extra ("amazng" finds "amazing"). */
function wordMatches(word: string, term: string, typos: boolean): boolean {
  if (word.startsWith(term)) return true;
  return typos && term.length >= 5 && word[0] === term[0] && nearlySame(word, term);
}

function nearlySame(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** A searched word's stem, so it finds its other endings: "praising",
 * "praised" and "praises" all find "praise". Words are matched by how they
 * start, so this only needs to cut the ending off. */
export function stem(word: string): string {
  // "-ing" and "-ed" only off a word that's still four letters without
  // them ("praising", not "bring" or "breed").
  for (const end of ["ing", "ed"]) {
    if (word.endsWith(end) && word.length - end.length >= 4) return word.slice(0, -end.length);
  }
  // "-es" only where English adds it: "crosses", "boxes", "churches".
  if (/(s|x|z|ch|sh)es$/.test(word) && word.length >= 5) return word.slice(0, -2);
  // A plain "-s": "fires", "songs" — not "glass" or "his".
  if (word.endsWith("s") && !word.endsWith("ss") && word.length >= 4) return word.slice(0, -1);
  return word;
}

function songInput(input: NewSongInput, created: number, updated: number): Omit<SongRow, "id"> {
  return {
    title: input.title.trim(),
    body_text: input.body_text,
    ccli: input.ccli?.trim() || null,
    author: input.author?.trim() || null,
    copyright: input.copyright?.trim() || null,
    default_tempo_wps: input.default_tempo_wps ?? null,
    slide_order: input.slide_order?.trim() || null,
    created_at: created,
    updated_at: updated,
  };
}

/** Newest service first: by its date, else when it was last used or made. */
function newestFirst(a: SetlistRow, b: SetlistRow): number {
  // Both in the planner's own time zone, as service dates are.
  const day = (s: SetlistRow) => s.service_date ?? isoDate(new Date(s.last_used_at ?? s.created_at));
  return (
    day(b).localeCompare(day(a)) ||
    (b.last_used_at ?? b.created_at) - (a.last_used_at ?? a.created_at) ||
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  );
}

/** A new scripture or text item's content and slides. A text item's words
 * become its slides, one per blank-line-separated block, as a saved reading
 * does on the desktop; with no words, its title is the slide, as a text item
 * made there starts. */
function itemContent(kind: ServiceItemKind, content: object): Pick<SetlistItemRow, "content" | "slides_override"> {
  if (kind === "scripture") return { content: JSON.stringify(content), slides_override: null };
  const { title, body } = content as { title?: string; body?: string };
  const t = title?.trim() || "Text";
  return { content: JSON.stringify({ title: t }), slides_override: body?.trim() ? readingSlides(body) : textSlides([t]) };
}

/** The key a song's chords are written in: its chart's `original_key`, else
 * the `key` inside the chart. Null without a chart. */
function writtenKey(song: Fields): string | null {
  const chart = song.chart as Fields | undefined;
  if (!chart) return null;
  if (typeof chart.original_key === "string" && chart.original_key.trim()) return chart.original_key.trim();
  try {
    const k = (JSON.parse(String(chart.chart_json ?? "")) as { key?: unknown }).key;
    return typeof k === "string" && k.trim() ? k.trim() : null;
  } catch {
    return null;
  }
}
