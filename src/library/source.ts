/**
 * Where a client's library lives: one interface, one implementation per
 * platform (docs/roadmap/WEB_AND_MOBILE.md, "Layers").
 *
 * - desktop (and mobile, later): the app's own database, through Tauri;
 *   `desktop.ts`. Sync runs underneath in Rust.
 * - web: the organization's records from the server, kept in the browser.
 *
 * Shared views take their data from here, never from `invoke()`. What a
 * platform adds beyond the library comes from `components/platform.tsx`.
 */

import type { Permissions } from "@/core/roles";
import type { SongKeys } from "@/core/songKeys";
import type { DisplayLook } from "@/lib/look";
import type { MeaningStatus, SemanticHit } from "@/lib/smartSearch/search";
import type { ChartImportItem, ChartImportSummary, ChartMetaRow, NewSongInput, ReadingRow, ServiceRow, SetlistDetail, SetlistRow, SongChart, SongRow, SongSort } from "@/core/library";

export type ServiceItemKind = "scripture" | "text";

export interface LibrarySource {
  /** What the signed-in person may change here (their role; everything in
   * this computer's own library). The server enforces it; the screens
   * follow it so nothing is offered that would be refused. */
  getPermissions(): Promise<Permissions>;

  /** Every song, by title unless another order is asked for. */
  listSongs(sort?: SongSort): Promise<SongRow[]>;
  getSong(id: string): Promise<SongRow | null>;
  createSong(input: NewSongInput): Promise<string>;
  /** Save a song. `opened` is the song as the editor opened it: then only
   * what was changed since goes up, so an edit made meanwhile on another
   * device to a field left alone here isn't overwritten. */
  updateSong(id: string, input: NewSongInput, opened?: SongRow): Promise<void>;
  deleteSong(id: string): Promise<void>;
  /** The song's chord chart, or null when it has none. */
  getChart(songId: string): Promise<SongChart | null>;
  /** Keep the song's chord chart; `null` when it has none any more. */
  saveChart(songId: string, chart: SongChart | null): Promise<void>;
  /** Bring charts in from files: each onto a song already here (filling in
   * only credits it lacks, renaming sections only while its words are as
   * they were), or as a new song. */
  importCharts(items: ChartImportItem[]): Promise<ChartImportSummary>;
  /** Song id → its chart's written key, for every song with a chart. */
  listChartKeys(): Promise<Record<string, string | null>>;
  /** Song id → the key it's usually played in: the one most used in its
   * last services, else its chart's written key. */
  listUsualKeys(): Promise<Record<string, string>>;
  /** A song's usual key, the keys it's been played in, and its keys that work. */
  getSongKeys(songId: string): Promise<SongKeys>;
  /** Set (or clear, with null) a song's keys that work: "G-Bb", or "A". */
  setSongKeyRange(songId: string, range: string | null): Promise<void>;
  /** Song id → the key, tempo and time signature its chart gives. */
  listChartMeta(): Promise<Record<string, ChartMetaRow>>;

  // What the search box (`smartSearch`) reads.
  /** Songs whose title, words or credits have every word typed (each as
   * the start of a word), best first: a title that is the query leads. */
  searchSongs(query: string): Promise<SongRow[]>;
  /** The services run most recently, newest first (the service log). */
  listRecentServices(limit: number): Promise<ServiceRow[]>;
  /** Songs by what they're about; "unavailable" where it can't. */
  searchByMeaning(texts: string[], limit: number): Promise<{ status: Exclude<MeaningStatus, "unused">; hits: SemanticHit[] }>;

  listSetlists(): Promise<SetlistRow[]>;
  getSetlist(id: string): Promise<SetlistDetail | null>;
  /** `serviceDate` is the day it's for, `YYYY-MM-DD`. */
  createSetlist(name: string, serviceDate?: string | null): Promise<string>;
  renameSetlist(id: string, name: string): Promise<void>;
  setServiceDate(id: string, serviceDate: string | null): Promise<void>;
  deleteSetlist(id: string): Promise<void>;
  copySetlist(sourceId: string, name: string, serviceDate?: string | null): Promise<string>;

  addSong(setlistId: string, songId: string): Promise<string>;
  /** Add a passage or text slide, after `afterItemId` (else at the end),
   * with its own slides if they were already made. */
  addServiceItem(
    setlistId: string,
    kind: ServiceItemKind,
    content: object,
    opts?: { afterItemId?: string | null; slidesOverride?: string | null },
  ): Promise<string>;
  removeItem(setlistId: string, itemId: string): Promise<void>;
  reorderItems(setlistId: string, itemIds: string[]): Promise<void>;
  setItemKey(setlistId: string, itemId: string, key: string | null): Promise<void>;
  setItemSlides(setlistId: string, itemId: string, slidesOverride: string | null): Promise<void>;
  /** Change a scripture or text item: its content and, for text, its slides. */
  setItemContent(setlistId: string, itemId: string, content: object, slidesOverride?: string | null): Promise<void>;
  /** An item's own look in this service (a `DisplayLook` as JSON), or null for the usual one. */
  setItemLook(setlistId: string, itemId: string, look: string | null): Promise<void>;

  /** How the library's slides look on the screen (its display look), so a
   * slide card is drawn as the room will see it. */
  getLook(): Promise<DisplayLook>;
  /** Scripture's own look, or null when it wears the usual one. */
  getScriptureLook(): Promise<DisplayLook | null>;

  listReadings(): Promise<ReadingRow[]>;
  saveReading(title: string, bodyText: string): Promise<string>;
  deleteReading(id: string): Promise<void>;

  /** Called whenever the library changes underneath (sync, another window,
   * an AI assistant). Returns a function that stops it. */
  onChange(listener: () => void): () => void;
}
