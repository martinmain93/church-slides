/**
 * "Sounds like you're in C": the player isn't in the key on the page, so one
 * tap moves the chords there, just for them. It waits to be
 * answered (both hands are on the instrument), and each key is asked about once.
 */

import { X } from "lucide-react";

import { KEY_BUTTON_ID } from "@/components/band/ChartControls";
import type { BandSong } from "@/lib/band/protocol";
import { clampTranspose } from "@/lib/band/protocol";
import { transposeKey } from "@/lib/chords/chord";

const mod12 = (n: number) => ((n % 12) + 12) % 12;

export function KeyChip({
  song,
  played,
  capo,
  answered,
  onAnswered,
  onTranspose,
}: {
  song: BandSong;
  /** Semitones up from the chart's written key, as heard; null: not known. */
  played: number | null;
  capo: number;
  /** The keys already offered for this song, taken or not. */
  answered: readonly number[];
  onAnswered: (played: number) => void;
  onTranspose: (semitones: number) => void;
}) {
  const written = song.chart?.key;
  // Playing the shapes on the page with no capo on isn't another key: moving
  // the chords would take those shapes away.
  const reading = played === mod12(song.transpose) || played === mod12(song.transpose - capo);
  const offer = written && played !== null && !reading && !answered.includes(played) ? played : null;

  const answer = (take: boolean) => {
    if (offer === null) return;
    onAnswered(offer);
    if (take) onTranspose(clampTranspose(offer));
    // the chip goes: a keyboard is left on the key it was about
    document.getElementById(KEY_BUTTON_ID)?.focus({ preventScroll: true });
  };
  return (
    // Over the chart's end, not below it: the line being sung doesn't move.
    // Always here, so a screen reader hears the chip arrive.
    <div role="status" onKeyDown={(e) => e.key === "Escape" && answer(false)}>
      {offer !== null && written && (
        <div className="absolute bottom-3 left-1/2 z-10 flex w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-background py-1 dark:bg-muted pl-4 pr-1 text-sm shadow-lg" data-testid="key-chip">
          <span className="min-w-0">Sounds like you&rsquo;re in {transposeKey(written, offer)}</span>
          <button type="button" className="ml-1 min-h-11 shrink-0 rounded-full px-3 font-medium text-emerald-700 hover:bg-muted dark:text-emerald-300" onClick={() => answer(true)}>
            Change key
          </button>
          <button type="button" className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted" aria-label="Keep this key" onClick={() => answer(false)}>
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
