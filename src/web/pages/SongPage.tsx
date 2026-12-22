/**
 * A song to play: the band chart (`BandChartView`) in practice mode. Opened
 * from a service, it's that service from this song on, in its keys — move
 * through it as you will, as the band screen moves on Sunday. Opened from
 * the library, it's the one song. Trying another key is yours alone.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, LocateFixed, Mic, Pencil } from "lucide-react";

import { BandChartView } from "@/components/band/BandChartView";
import { clampTranspose } from "@/lib/band/protocol";
import { practiceSet, practiceSong } from "@/lib/band/practiceSet";
import { serviceTranspose } from "@/lib/chords/chart";
import { transposeKey } from "@/lib/chords/chord";
import { sectionLabel } from "@/lib/parseSong";
import { useListen, type Listen } from "@/lib/practice/useListen";
import { cn } from "@/lib/utils";
import type { BandSong } from "@/lib/band/protocol";
import { usePermissions } from "@/library/context";
import { WEB_CHART_PREFS } from "@/web/live";
import { go, href } from "@/web/route";
import { Empty, ErrorLine, iconButtonClass, useLibraryData, useTitle } from "@/web/ui";


export function SongPage({
  id,
  playKey,
  back,
  from = null,
  itemId = null,
  live,
  listenAddress,
}: {
  id: string;
  /** Opened on its own: the key to show it in (else its written key). */
  playKey: string | null;
  back: string;
  /** The service it was opened from, and which of its items. */
  from?: string | null;
  itemId?: string | null;
  /** Shown above the chart (the "Live now: Follow" bar). */
  live?: ReactNode;
  /** Where Listen connects; absent when the organization doesn't have it. */
  listenAddress?: () => Promise<string>;
}) {
  const { editSongs } = usePermissions();
  const { data: set, error } = useLibraryData(
    (lib) => (from ? practiceSet(lib, from) : practiceSong(lib, id)),
    [from, from ? null : id],
  );
  // Keys tried while practising: yours alone, per song, for this visit.
  const [tried, setTried] = useState<Record<string, number>>({});
  const songs = useMemo(() => {
    if (!set) return [];
    return set.songs.map((s) => {
      // On its own, a song shows in the key it was opened in.
      const opened = !from && playKey ? serviceTranspose(s.chart, playKey) : s.transpose;
      return { ...s, transpose: tried[s.itemId] ?? opened };
    });
  }, [set, tried, from, playKey]);
  // The item asked for; if it's gone from the service, this song in it.
  const byItem = songs.findIndex((s) => s.itemId === (from ? itemId : id));
  const found = byItem >= 0 ? byItem : songs.findIndex((s) => s.songId === id);
  const songIdx = found;
  const song = songIdx >= 0 ? songs[songIdx] : undefined;
  useTitle(song?.title ?? "Song");
  const listen = useListen({
    songs,
    songIdx,
    address: listenAddress,
    onSong: (i) => songs[i] && goTo(songs[i].itemId),
  });

  // Opened at an item that's gone: the address follows the song shown, so
  // Back and a reload come back to it.
  useEffect(() => {
    if (!from || !set) return;
    // Not in the service any more at all: the song on its own, not another one.
    if (!song) go({ page: "song", id, key: null }, true);
    else if (song.itemId !== itemId) go({ page: "song", id: song.songId, key: null, from, item: song.itemId }, true);
  }, [from, set, song, itemId, id]);

  const goTo = (item: string) => {
    const to = songs.find((s) => s.itemId === item);
    if (to && from) go({ page: "song", id: to.songId, key: null, from, item }, true);
  };

  if (error) return <ErrorLine>{error}</ErrorLine>;
  if (set === null) return <Empty>{from ? "This service was deleted." : "This song was deleted."}</Empty>;
  if (!set) return null;

  return (
    <BandChartView
      className="h-full"
      songs={songs}
      songIdx={songIdx}
      prefsKey={WEB_CHART_PREFS}
      onTranspose={song ? (semitones) => setTried((t) => ({ ...t, [song.itemId]: clampTranspose(semitones) })) : undefined}
      keyNote={song && tried[song.itemId] !== undefined ? "just for you" : "try another, just for you"}
      glide={listen.state === "off" ? undefined : listen}
      strip={from && songs.length > 1 ? { onGo: goTo } : undefined}
      above={
        <>
          <div className="flex min-h-12 items-center gap-1 border-b border-border px-1 pt-[env(safe-area-inset-top)]">
            <a href={back} className={iconButtonClass} aria-label="Back">
              <ChevronLeft className="size-5" />
            </a>
            <span className="min-w-0 flex-1 text-sm text-muted-foreground" aria-live="polite">
              {notListening(listen) ?? <span className="block truncate">{from ? set.name : "Songs"}</span>}
            </span>
            {listenAddress && song && <ListenButton listen={listen} />}
            {editSongs && song && (
              <a
                href={href({ page: "edit-song", id: song.songId })}
                className={iconButtonClass}
                aria-label="Edit song"
                title="Edit"
                data-testid="edit-song"
              >
                <Pencil className="size-5" />
              </a>
            )}
          </div>
          {live}
        </>
      }
      songInfo={(s) => <SongFacts song={s} serviceTranspose={set.songs.find((o) => o.itemId === s.itemId)?.transpose ?? 0} inService={!!from} />}
      empty={songs.length === 0 ? <Empty>No songs in this service yet.</Empty> : undefined}
    />
  );
}

/** Beside the button while it isn't listening; null when there's nothing to say. */
function notListening({ state, problem }: Listen): ReactNode {
  const text = state === "reconnecting" ? "Not listening. Reconnecting" : problem;
  return text && <span className="line-clamp-2 text-xs leading-tight text-foreground">{text}</span>;
}

/** The chart scrolls with the singing: one button to start it, stop it, and
 * come back to it after scrolling away. */
function ListenButton({ listen }: { listen: Listen }) {
  const { state, following } = listen;
  const on = state !== "off";
  const away = on && !following;
  return (
    <button
      type="button"
      onClick={listen.tap}
      // While away it isn't a switch: it goes back to the line being sung.
      aria-pressed={away ? undefined : on}
      title={away ? "Back to the line being sung" : on ? "Stop listening" : "Scroll with your singing"}
      className={cn(
        "flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-sm [@media(pointer:coarse)]:min-h-11",
        away ? "border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300" : on ? "border-emerald-500 bg-emerald-500/15" : "border-border",
      )}
      data-testid="listen"
    >
      {away ? <LocateFixed className="size-4" aria-hidden /> : <Mic className={cn("size-4", state === "listening" && "text-emerald-600 dark:text-emerald-400")} aria-hidden />}
      {away ? "Follow" : state === "listening" ? "Listening" : state === "starting" ? "Starting…" : "Listen"}
    </button>
  );
}

/** Above the chart while practising: the order it's sung in, and its credits. */
function SongFacts({ song, serviceTranspose: moved, inService }: { song: BandSong; serviceTranspose: number; inService: boolean }) {
  const written = song.chart?.key ?? null;
  const serviceKey = written && inService && moved !== 0 ? transposeKey(written, moved) : null;
  // Each section once per run of slides: "Verse 1 · Chorus · Verse 2 · Chorus".
  const runs = song.slides.filter((s, i) => i === 0 || !sameSection(s.section, song.slides[i - 1]!.section));
  const order = runs
    .map((s) => sectionLabel(s.section))
    .map((l) => l.charAt(0).toUpperCase() + l.slice(1))
    .join(" · ");
  const facts = [
    song.author,
    song.credits?.ccli ? `CCLI ${song.credits.ccli}` : null,
    song.chart?.tempo ? `${song.chart.tempo} bpm` : null,
    song.chart?.time ?? null,
  ].filter(Boolean);
  return (
    <div className="mx-auto mb-3 max-w-3xl space-y-0.5 text-[0.8em] text-muted-foreground" data-testid="song-facts">
      {serviceKey && (
        <div className="text-foreground">
          In {serviceKey} for this service (written in {written})
        </div>
      )}
      {order && <div>Order: {order}</div>}
      {facts.length > 0 && <div>{facts.join(" · ")}</div>}
      {song.credits?.copyright && <div className="text-[0.9em]">{song.credits.copyright}</div>}
    </div>
  );
}

const sameSection = (a: { type: string; number: number }, b: { type: string; number: number }) => a.type === b.type && a.number === b.number;
