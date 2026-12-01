/**
 * The library's shapes, shared by every client: the desktop app, the web app
 * and (later) mobile. No React, no Tauri, no platform: see
 * docs/roadmap/WEB_AND_MOBILE.md, "Layers".
 */

/** How a song list is ordered: by title, last edited first, or most used
 * in services first. */
export type SongSort = "alphabetical" | "recently_edited" | "recently_added" | "popular";

export interface SongRow {
  id: string;
  title: string;
  body_text: string;
  ccli: string | null;
  author: string | null;
  copyright: string | null;
  default_tempo_wps: number | null;
  /** Compact section-reference spec defining the default play order, e.g.
   * "V1, V2, C, V3, C, B, C". Null/empty = each section once, document order. */
  slide_order: string | null;
  created_at: number;
  updated_at: number;
}

export interface SetlistRow {
  id: string;
  name: string;
  /** The day the service is for, `YYYY-MM-DD` (local, no time), or null. */
  service_date?: string | null;
  created_at: number;
  last_used_at: number | null;
  /** Item names in order (song titles, passage references, text titles) —
   * set by `listSetlists` only. */
  song_titles?: string[];
  /** How many of `song_titles` are songs. */
  song_count?: number;
}

export interface SetlistItemRow {
  id: string;
  setlist_id: string;
  /** A song, a Bible passage, or one-off text — see `serviceItems.ts`. */
  kind: "song" | "scripture" | "text";
  song_id: string | null;
  position: number;
  /** JSON array of slides edited for this setlist only, or null to use the
   * library song's body + slide_order. See `slideSequence.parseSlidesOverride`. */
  slides_override: string | null;
  /** A scripture or text item's content (JSON); null for a song. */
  content?: string | null;
  /** This item's own display look (JSON, `displayLook.ts`), or null for the
   * default style. Older builds leave it out. */
  look?: string | null;
  /** The key the song is played in for this service ("Bb", "Em"), or null
   * for its chart's own key. Older builds leave it out. */
  song_key?: string | null;
}

export interface SetlistItemWithSong extends SetlistItemRow {
  /** The library song — or, for a scripture or text item, the song-shaped
   * stand-in `getSetlist` gives it (`serviceItems.withServiceItems`). */
  song: SongRow | null;
}

export interface ReadingRow {
  id: string;
  title: string;
  body_text: string;
  created_at: number;
  updated_at: number;
}

export interface SetlistDetail extends SetlistRow {
  items: SetlistItemWithSong[];
}

export interface NewSongInput {
  title: string;
  body_text: string;
  ccli?: string | null;
  author?: string | null;
  copyright?: string | null;
  default_tempo_wps?: number | null;
  slide_order?: string | null;
}

/** A song's chord chart as stored beside it (`song_charts`; a song record's
 * `chart` field). `chart_json` is a `ChordChart` (src/lib/chords/chart.ts). */
/** What a song's chart says about it, for lists and search. */
export interface ChartMetaRow {
  key: string | null;
  tempo: number | null;
  time: string | null;
  /** False for a chart that holds only a key, tempo or time signature. */
  has_chords: boolean;
}

export interface SongChart {
  chart_json: string;
  /** The key the chart is written in ("G"), if known. */
  original_key: string | null;
}

/** A service that was run: when, and the songs it had (the service log). */
export interface ServiceRow {
  id: string;
  setlist_id: string;
  started_at: number;
  song_ids: string[];
}

/** A chart to bring in: onto a song already in the library, or as a new song. */
export interface ChartImportItem {
  /** Attach the chart to this library song instead of creating one. */
  existing_song_id: string | null;
  song: NewSongInput | null;
  chart_json: string;
  original_key: string | null;
  source_format: string | null;
  /** With `existing_song_id`: facts to fill in where the song has none. */
  fill_metadata?: { ccli: string | null; author: string | null; copyright: string | null } | null;
  /**
   * With `existing_song_id`: the song's lyrics with its sections named from
   * the chart (`relabel.ts`). Applied only if the song's body is still
   * `previous_body`, so an edit made meanwhile is never overwritten.
   */
  relabel?: { body_text: string; slide_order: string | null; previous_body: string } | null;
}

export interface ChartImportSummary {
  songs_created: number;
  charts_attached: number;
  song_ids: string[];
}

/** What a song can be followed by besides its words. */
export type SongReferenceKind = "lead_sheet" | "recording";

/** A lead sheet (or recording) to keep with a song. */
export interface NewSongReference {
  song_id: string;
  kind: SongReferenceKind;
  source_name: string | null;
  /** The reference itself (for a lead sheet, the engine's parsed score). */
  data_json: string;
  /** Small display facts (bars, key, sections…) as JSON. */
  summary_json: string | null;
}
