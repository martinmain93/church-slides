/**
 * A service from the library as the band chart shows it: the same shape the
 * live band socket sends (`BandSetlist`), so practising and following live
 * are one view (docs/roadmap/BAND_CHART.md). Songs only — passages and text
 * slides are the room's, not the band's.
 */

import type { SetlistItemWithSong, SongRow } from "@/core/library";
import type { BandSetlist, BandSong } from "@/lib/band/protocol";
import { serviceTranspose, storedChartWithKey } from "@/lib/chords/chart";
import { sungSlides } from "@/lib/slideSequence";
import type { LibrarySource } from "@/library/source";

/** One song as the band reads it: its slides in sung order, its chart, and
 * the move from the chart's key to `playKey` (a service's key for it). */
async function bandSong(
  library: LibrarySource,
  itemId: string,
  song: SongRow,
  playKey: string | null,
  slidesOverride: string | null,
): Promise<BandSong> {
  const chart = storedChartWithKey(await library.getChart(song.id).catch(() => null));
  return {
    itemId,
    songId: song.id,
    title: song.title,
    author: song.author,
    slides: sungSlides(song, slidesOverride),
    chart,
    // As the band screen does it: the short way round.
    transpose: serviceTranspose(chart, playKey),
    credits: { ccli: song.ccli, copyright: song.copyright },
  };
}

/** A service's songs, in order, in its keys. Null when it's gone. */
export async function practiceSet(library: LibrarySource, setlistId: string): Promise<BandSetlist | null> {
  const service = await library.getSetlist(setlistId);
  if (!service) return null;
  const items = service.items.filter((i): i is SetlistItemWithSong & { song: SongRow } => i.kind === "song" && !!i.song);
  return {
    setlistId,
    name: service.name,
    songs: await Promise.all(items.map((i) => bandSong(library, i.id, i.song, i.song_key ?? null, i.slides_override))),
    // Practising adds nothing to the service.
    canAddSongs: false,
  };
}

/** One song from the library, on its own, in its written key. */
export async function practiceSong(library: LibrarySource, songId: string): Promise<BandSetlist | null> {
  const song = await library.getSong(songId);
  if (!song) return null;
  return { setlistId: "", name: song.title, songs: [await bandSong(library, songId, song, null, null)], canAddSongs: false };
}
