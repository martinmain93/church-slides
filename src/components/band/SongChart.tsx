/**
 * A song as the band reads it: each slide's section and words in the order
 * they're sung, with the chords over them, and the instrumental runs (an
 * intro, a turnaround) between. One view for the band screens that follow
 * the service live and for the web app's song page.
 *
 * Live, the slide on screen is highlighted and kept in view, and the leader
 * can tap another to put it up.
 */

import { useEffect, useMemo, useRef } from "react";

import { ChordLyrics } from "@/components/band/ChordLyrics";
import { alignRewordedSlides, transposeLines, type AlignedSlide, type ChartLine, type ChordChart } from "@/lib/chords/chart";
import { transposeKey } from "@/lib/chords/chord";
import { sectionLabel, tokenize, type ParsedSection } from "@/lib/parseSong";
import { layoutFlow, type FlowLine } from "@/lib/presentation/flow";
import { isBlankSlide } from "@/lib/slideSequence";
import { scrollBehavior } from "@/lib/scrollBehavior";

function ChordBlock({
  lines,
  show,
  timed,
}: {
  lines: (ChartLine | AlignedSlide["lines"][number])[];
  show: boolean;
  /** The words each line covers, for a chart that follows the singing. */
  timed?: FlowLine[];
}) {
  return (
    <div className="leading-snug">
      {lines.map((line, i) => (
        // `data-from`: read by useGlide to find the line being sung.
        <div key={i} data-from={timed?.[i]?.start} data-to={timed?.[i]?.end}>
          <ChordLyrics text={line.text} chords={line.chords} showChords={show} chordClassName="font-bold text-sky-700 dark:text-sky-400" />
        </div>
      ))}
    </div>
  );
}

export function SongChart({
  slides,
  chart,
  shift = 0,
  showChords,
  currentSlide,
  pickedSlide,
  onPick,
}: {
  /** The slides in the order they're sung. */
  slides: { section: ParsedSection; lyrics: string }[];
  chart: ChordChart | null;
  /** Semitones from the written key to the chords shown (a service's key, a capo). */
  shift?: number;
  showChords: boolean;
  /** Live: the slide on screen, highlighted and kept in view. */
  currentSlide?: number;
  /** Leader only: the slide just tapped, until it's on the projector. */
  pickedSlide?: number;
  /** Leader only: put this slide on the projector. */
  onPick?: (slideIdx: number) => void;
}) {
  const aligned = useMemo<AlignedSlide[]>(
    () =>
      chart
        ? alignRewordedSlides(chart, slides)
        : slides.map((s) => ({ lines: s.lyrics.split("\n").map((text) => ({ text, chords: [] })), after: [], matched: false })),
    [chart, slides],
  );
  // Line by line, the words as the listener counts them.
  const timed = useMemo(
    () => new Map(layoutFlow(slides.map((s) => ({ lyrics: s.lyrics, words: tokenize(s.lyrics) }))).map((s) => [s.slideIdx, s.lines])),
    [slides],
  );
  const shownKey = chart?.key ? transposeKey(chart.key, shift) : null;
  const live = currentSlide !== undefined;

  const refs = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    if (currentSlide === undefined) return;
    // Keep the current slide near the top, with the one before it just
    // visible, so the eye has context and the next lines are on screen.
    refs.current[currentSlide]?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  }, [currentSlide]);

  if (slides.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">This song has no words yet.</p>;

  return (
    <div className={`flex max-w-3xl flex-col gap-3 ${live ? "mx-auto" : ""}`} data-testid="song-words">
      {slides.map((slide, i) => {
        const a = aligned[i]!;
        const active = i === currentSlide;
        const waiting = i === pickedSlide && !active;
        // The one on screen too: it takes back a tap that hasn't landed yet,
        // and holds it against the AI.
        // A plain click, not a pointer-down: a click doesn't fire when the
        // finger was scrolling, so reading down the chart can't move slides.
        const pick =
          onPick
            ? {
                role: "button",
                tabIndex: 0,
                "aria-label": `Show ${isBlankSlide(slide) ? "song start" : sectionLabel(slide.section)}`,
                onClick: () => onPick(i),
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onPick(i);
                  }
                },
              }
            : {};
        const pickable = onPick ? `cursor-pointer active:bg-muted/50 ${waiting || active ? "" : "hover:border-border"}` : "";
        const lines = transposeLines(a.lines, shift, shownKey);
        const blank = isBlankSlide(slide);
        if (blank && a.after.length === 0) {
          // Only live: read at leisure, the song simply starts.
          if (!live) return null;
          return (
            <section
              key={i}
              ref={(el) => {
                refs.current[i] = el;
              }}
              data-active={active || undefined}
              {...pick}
              className={`scroll-mt-2 rounded-lg border px-3 py-2 text-sm ${active ? "border-emerald-500 bg-emerald-500/10" : waiting ? "border-emerald-500" : "border-dashed border-border text-muted-foreground"} ${pickable}`}
              data-waiting={waiting || undefined}
            >
              Song start
            </section>
          );
        }
        return (
          <section
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            data-active={active || undefined}
            data-waiting={waiting || undefined}
            aria-label={blank ? undefined : sectionLabel(slide.section)}
            {...pick}
            className={`scroll-mt-2 rounded-lg border px-3 py-2 transition-colors ${
              active ? "border-emerald-500 bg-emerald-500/10" : waiting ? "border-emerald-500" : live ? "border-transparent opacity-80" : "border-transparent"
            } ${pickable}`}
          >
            {!blank && (
              // The bar shows beside the part being sung (useGlide marks it).
              <div
                data-part
                data-slide={i}
                className="relative before:absolute before:-left-2 before:inset-y-0 before:w-[3px] before:rounded-full before:bg-emerald-500/50 before:opacity-0 before:transition-opacity before:duration-300 before:content-[''] data-[singing]:before:opacity-100"
              >
                <div className="mb-1 text-[0.875em] font-semibold text-muted-foreground first-letter:uppercase">
                  {sectionLabel(slide.section)}
                </div>
                <ChordBlock lines={lines} show={showChords} timed={timed.get(i)} />
              </div>
            )}
            {showChords &&
              a.after.map((run, j) => (
                <div key={j} className="mt-2">
                  <div className="text-[0.875em] font-semibold text-muted-foreground first-letter:uppercase">{run.label}</div>
                  <ChordBlock lines={transposeLines(run.lines, shift, shownKey)} show />
                </div>
              ))}
          </section>
        );
      })}
    </div>
  );
}
