import { ChevronRight, Pencil } from "lucide-react";

import { KeyMenu, ReadingControls, useDevicePrefs } from "@/components/band/ChartControls";
import { SongChart } from "@/components/band/SongChart";
import { KeyBadge } from "@/components/KeyBadge";
import { chartHasChords, parseStoredChart, writtenKeyOf } from "@/lib/chords/chart";
import { semitonesToKey } from "@/lib/chords/chord";
import { sungSlides } from "@/lib/slideSequence";
import { usePermissions } from "@/library/context";
import { href } from "@/web/route";
import { Empty, ErrorLine, PageHeader, iconButtonClass, useLibraryData, useTitle } from "@/web/ui";


const PREFS_KEY = "church-slides.web.chart-prefs";

/** The slides of a song in the order they're sung: the service's own
 * (its order for that service), else the song's Order, else each section once. */

export function SongPage({
  id,
  playKey,
  back,
  from = null,
  itemId = null,
}: {
  id: string;
  playKey: string | null;
  back: string;
  /** The service it was opened from, and which of its items. */
  from?: string | null;
  itemId?: string | null;
}) {
  const { data, error } = useLibraryData(
    async (lib) => {
      const song = await lib.getSong(id);
      const stored = song ? await lib.getChart(id) : null;
      const service = from ? await lib.getSetlist(from) : null;
      const at = service?.items.findIndex((i) => i.id === itemId) ?? -1;
      const item = at >= 0 ? service!.items[at]! : null;
      // The next song in the service: what the band turns to.
      const next = service && at >= 0 ? (service.items.slice(at + 1).find((i) => i.kind === "song" && i.song) ?? null) : null;
      return { song, chart: parseStoredChart(stored?.chart_json), writtenKey: writtenKeyOf(stored), item, next };
    },
    [id, from, itemId],
  );
  // This device's way of reading charts: text size, chords, capo — as on a band screen.
  const [prefs, setPrefs] = useDevicePrefs(PREFS_KEY);
  const { editSongs } = usePermissions();
  useTitle(data?.song?.title ?? "Song");

  if (!data) return <PageHeader title="" back={back} />;
  const { song, chart, writtenKey, item, next } = data;
  if (!song) {
    return (
      <>
        <PageHeader title="Song" back={back} />
        <Empty>This song was deleted.</Empty>
      </>
    );
  }
  const hasChords = !!chart && chartHasChords(chart);
  const shownKey = playKey ?? writtenKey;
  const facts = [song.author, song.ccli ? `CCLI ${song.ccli}` : null, chart?.tempo ? `${chart.tempo} bpm` : null, chart?.time ?? null].filter(Boolean);

  return (
    <>
      <PageHeader
        title={song.title}
        back={back}
        wrap
        action={
          <>
            {hasChords && (
              // Hangs from the (sticky, so positioned) header's right edge.
              <div>
                <KeyMenu
                  title={song.title}
                  writtenKey={writtenKey}
                  playedKey={shownKey}
                  capo={prefs.capo}
                  onCapo={(capo) => setPrefs({ capo })}
                  keyNote={playKey ? "the service's key" : undefined}
                />
              </div>
            )}
            {editSongs && (
              <a href={href({ page: "edit-song", id })} className={iconButtonClass} aria-label="Edit song" title="Edit" data-testid="edit-song">
                <Pencil className="size-5" />
              </a>
            )}
          </>
        }
      />
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="space-y-5 px-4 py-4">
        {(shownKey || facts.length > 0 || song.copyright) && (
          <div className="flex items-start gap-3">
            {shownKey && <KeyBadge songKey={shownKey} className="mt-0.5" />}
            <div className="min-w-0 flex-1 space-y-0.5 text-sm leading-relaxed text-muted-foreground">
              {shownKey && !(playKey && writtenKey && playKey !== writtenKey) && <div className="text-foreground">Key {shownKey}</div>}
              {facts.length > 0 && <div>{facts.join(" · ")}</div>}
              {playKey && writtenKey && playKey !== writtenKey && (
                <div>
                  In {playKey} for this service (original key {writtenKey})
                </div>
              )}
              {song.copyright && <div className="text-xs">{song.copyright}</div>}
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <ReadingControls prefs={prefs} onChange={setPrefs} hasChords={hasChords} />
        </div>
        <div style={{ fontSize: `${16 * prefs.scale}px` }}>
          <SongChart
            slides={sungSlides(song, item?.slides_override)}
            chart={chart}
            // The service's key, then back down by this device's capo.
            shift={(writtenKey && playKey ? semitonesToKey(writtenKey, playKey) : 0) - prefs.capo}
            showChords={hasChords && prefs.showChords}
          />
        </div>
        {next?.song_id && from && (
          <a
            href={href({ page: "song", id: next.song_id, key: next.song_key ?? null, from, item: next.id })}
            className="flex min-h-14 items-center gap-2 rounded-md border border-border px-4 text-sm hover:bg-muted/50"
            data-testid="next-song"
          >
            <span className="text-muted-foreground">Next:</span>
            <span className="min-w-0 flex-1 truncate font-medium">{next.song?.title}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </a>
        )}
      </div>
    </>
  );
}
