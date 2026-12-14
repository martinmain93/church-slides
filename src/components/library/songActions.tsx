/**
 * What can be done to songs from the library list, one or several at once:
 * add them to a coming service, or delete them (after saying which services
 * lose them). The right-click menu on a song and the bar shown while several
 * are picked both use these, so they say and do the same thing.
 */

import { useEffect, useState } from "react";

import type { SetlistRow, SongRow } from "@/core/library";
import { useConfirm } from "@/lib/confirm";
import { deleteSongMessage, deleteSongsMessage } from "@/lib/deleteSongText";
import { groupServices } from "@/lib/setlistName";
import { useToast } from "@/lib/toast";
import { useLibrary } from "@/library/context";

/** How many coming services the menus offer to add to. */
const OFFERED = 3;

export function useSongActions(loadKey: unknown) {
  const library = useLibrary();
  const confirm = useConfirm();
  const toast = useToast();
  const [coming, setComing] = useState<SetlistRow[]>([]);

  useEffect(() => {
    let live = true;
    library.listSetlists().then(
      (all) => live && setComing(groupServices(all).upcoming.slice(0, OFFERED)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [library, loadKey]);

  /** Delete after a confirm that names the services that lose them. The ids
   *  that went (none if the person cancelled). */
  async function deleteSongs(songs: SongRow[]): Promise<Set<string>> {
    const gone = new Set<string>();
    if (songs.length === 0) return gone;
    const ids = new Set(songs.map((s) => s.id));
    const usedBy: string[] = [];
    for (const sl of await library.listSetlists().catch(() => [])) {
      const detail = await library.getSetlist(sl.id).catch(() => null);
      if (detail?.items.some((i) => i.song_id !== null && ids.has(i.song_id))) usedBy.push(sl.name);
    }
    const one = songs.length === 1;
    const ok = await confirm({
      title: one ? `Delete "${songs[0]!.title || "this song"}"?` : `Delete ${songs.length} songs?`,
      message: one ? deleteSongMessage(usedBy) : deleteSongsMessage(songs.length, usedBy),
      confirmLabel: "Delete",
      variant: "destructive",
    });
    if (!ok) return gone;
    let failed = 0;
    for (const s of songs) {
      try {
        await library.deleteSong(s.id);
        gone.add(s.id);
      } catch {
        failed++;
      }
    }
    if (failed > 0) toast.error(failed === songs.length ? "Delete failed." : `${failed} of ${songs.length} songs couldn't be deleted.`);
    else toast.success(one ? `Deleted "${songs[0]!.title || "song"}".` : `Deleted ${songs.length} songs.`);
    return gone;
  }

  /** Adds the songs the service doesn't have yet, and says which it had. */
  async function addToService(service: SetlistRow, songs: SongRow[]): Promise<void> {
    const name = service.name || "the service";
    const detail = await library.getSetlist(service.id).catch(() => null);
    if (!detail) {
      // Without its songs, there's no telling what it has already.
      toast.error(`Couldn't open ${name}.`);
      return;
    }
    const there = new Set(detail.items.map((i) => i.song_id).filter((id) => id !== null));
    const already = songs.filter((s) => there.has(s.id));
    const fresh = songs.filter((s) => !there.has(s.id));
    if (fresh.length === 0) {
      toast.show(songs.length === 1 ? `"${songs[0]!.title || "That song"}" is already in ${name}.` : `They're all in ${name} already.`);
      return;
    }
    songs = fresh;
    let added = 0;
    for (const s of songs) {
      try {
        await library.addSong(service.id, s.id);
        added++;
      } catch {
        // Counted below.
      }
    }
    if (added === songs.length) {
      const what = added === 1 ? `"${songs[0]!.title || "song"}"` : `${added} songs`;
      const skipped = already.length === 0 ? "" : already.length === 1 ? " One was already in it." : ` ${already.length} were already in it.`;
      toast.success(`Added ${what} to ${name}.${skipped}`);
    } else {
      toast.error(`Added ${added} of ${songs.length} songs to ${name}.`);
    }
  }

  return { coming, deleteSongs, addToService };
}
