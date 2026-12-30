/**
 * The chart on a tablet or larger: the whole song at once, in columns, and
 * nothing moves unless it has to (docs/done/PROPRESENTER_AND_BAND_CHARTS.md).
 *
 * - A part is written once; the order it's played in runs along the top.
 * - The text is as large as fits the song on one page. When it can't fit at a
 *   size that reads from a music stand, the song turns by the page.
 * - Following marks the part being sung, and turns the page only when that
 *   part isn't on it. Turned by hand, the page stays until the next part.
 * - The controls show on a tap and go by themselves; the screen's edges (or a
 *   page-turner pedal, or a swipe) turn the page, then the song. A pinch sizes
 *   the text.
 *
 * A phone, and the leader's screen, have `SongChart` instead.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { ChordLyrics } from "@/components/band/ChordLyrics";
import { LARGEST_SCALE, SMALLEST_SCALE, useChartGestures, type ScaleReach } from "@/lib/band/chartGestures";
import type { BandSong } from "@/lib/band/protocol";
import { COLUMN_GAP, fitParts, PART_GAP, pageOf, stillSong, type Fit, type PartSize, type StillPart, type StillSong } from "@/lib/band/stillChart";
import { transposeLines } from "@/lib/chords/chart";
import { transposeKey } from "@/lib/chords/chord";
import { sungLine, type Glide } from "@/lib/practice/useGlide";
import { layoutFlow, trackWordAt } from "@/lib/presentation/flow";
import { steadyNow } from "@/lib/steadyNow";
import { tokenize } from "@/lib/parseSong";

/** The smallest text that reads from a music stand, px: what the scrolling
 * chart has always used. "Aa" makes it smaller or larger. */
const SMALLEST = 16;
/** The largest: a monitor across the stage is read from further away than a stand. */
const largestAt = (height: number) => Math.max(28, height / 24);
/** How long the controls stay once nobody touches them. */
const CONTROLS_MS = 5_000;
/** A double tap's second one isn't for the control that came up under it. */
const APPEAR_MS = 400;
/** How often to look where the singing is. */
const TRACK_MS = 100;

/** A tablet or larger, either way up. A phone on its side is too low for columns. */
const LARGE = "(min-width: 700px) and (min-height: 500px)";

export function useLargeScreen(): boolean {
  const [large, setLarge] = useState(() => window.matchMedia?.(LARGE).matches ?? false);
  useEffect(() => {
    const q = window.matchMedia?.(LARGE);
    if (!q) return;
    const on = () => setLarge(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return large;
}

/** The listener often takes back a word or two. Only a slide it goes back to
 * for this long is gone back to, or the page would turn back and forth. */
const BACK_MS = 1_000;

/** The slide Listen says is being sung, and whether words are heard there now. */
export function useSungSlide(song: BandSong | undefined, glide: Glide | undefined): { slide: number; words: boolean } | null {
  const [sung, setSung] = useState<{ itemId: string; slide: number; words: boolean } | null>(null);
  const behindSince = useRef<number | null>(null);
  const lines = useMemo(
    () =>
      song
        ? layoutFlow(song.slides.map((s) => ({ lyrics: s.lyrics, words: tokenize(s.lyrics) }))).flatMap((s) =>
            s.lines.filter((l) => l.end > l.start).map((l) => ({ from: l.start, to: l.end, slide: s.slideIdx })),
          )
        : [],
    [song],
  );
  const track = glide?.track ?? null;
  const words = glide?.words ?? false;
  const itemId = song?.itemId;
  const at = useRef(sung);
  useEffect(() => {
    const say = (next: typeof sung) => {
      if (next?.itemId === at.current?.itemId && next?.slide === at.current?.slide && next?.words === at.current?.words) return;
      at.current = next;
      setSung(next);
    };
    if (!track || itemId === undefined) {
      behindSince.current = null;
      return say(null);
    }
    const look = () => {
      const was = at.current?.itemId === itemId ? at.current : null;
      // No words heard: it stands where it was.
      if (!words) return say(was && { ...was, words: false });
      const slide = sungLine(lines, trackWordAt(track, Date.now()), track.limit)?.slide;
      if (slide === undefined) return;
      if (was && slide < was.slide && !track.jump) {
        behindSince.current ??= steadyNow();
        if (steadyNow() - behindSince.current < BACK_MS) return say({ ...was, words: true });
      }
      behindSince.current = null;
      say({ itemId, slide, words: true });
    };
    look();
    const t = setInterval(look, TRACK_MS);
    return () => clearInterval(t);
  }, [track, words, lines, itemId]);
  return sung?.itemId === itemId ? sung : null;
}

interface Place {
  /** The song it's in: another one opens at its start. */
  itemId: string;
  part: number;
  line: number;
}

export function StillChart({
  song,
  shift,
  songKey,
  capo,
  showChords,
  scale,
  onScale,
  reach,
  slide = null,
  marked = true,
  following = true,
  onHand,
  onReached,
  before,
  after,
  onSong,
  goBack,
  badge,
  log,
  controls,
  onControlsGone,
  hold = false,
  children,
}: {
  song: BandSong;
  /** Semitones from the written key to the chords shown. */
  shift: number;
  /** The key it's played in, and this device's capo. */
  songKey: string | null;
  capo: number;
  showChords: boolean;
  scale: number;
  onScale: (scale: number) => void;
  /** Told which sizes would look the same as now, for Aa. */
  reach?: { current: ScaleReach | null };
  /** What's driving says this slide of the song; null: nothing is. */
  slide?: number | null;
  /** Mark it; not while Listen hears no words. */
  marked?: boolean;
  /** Listen: false once the page was turned by hand. */
  following?: boolean;
  onHand?: () => void;
  onReached?: () => void;
  /** The songs either side, past the first and last page. */
  before?: string;
  after?: string;
  onSong: (itemId: string) => void;
  /** Turned away from what's being sung by hand: the way back to it. */
  goBack?: { label: string; go: () => void; /** From another song, so there's room to make under the words. */ apart?: boolean };
  /** Shown while it matters: the connection is down. */
  badge?: ReactNode;
  /** What the page did, for a practice that's being recorded. */
  log?: (event: object) => void;
  controls: ReactNode;
  onControlsGone?: () => void;
  /** Keep the controls up: something in them needs an answer. */
  hold?: boolean;
  /** Over the chart (the key you're playing in). */
  children?: ReactNode;
}) {
  // The operator sends the whole set again for any change to it: a song that
  // reads the same is the same, and isn't measured again.
  const still = useSame(useMemo(() => stillSong(song, showChords), [song, showChords]));
  const area = useRef<HTMLDivElement | null>(null);
  const measurer = useRef<HTMLDivElement | null>(null);
  const shownKey = song.chart?.key ? transposeKey(song.chart.key, shift) : null;
  const parts = useMemo(() => still.parts.map((p) => ({ ...p, lines: transposeLines(p.lines, shift, shownKey) })), [still, shift, shownKey]);
  const fit = useFit(area, measurer, parts, scale, showChords);

  // --- which page ---
  const [place, setPlace] = useState<Place & { end?: boolean }>({ itemId: song.itemId, part: 0, line: 0 });
  const pages = fit?.pages ?? NO_PAGES;
  const page = place.itemId !== song.itemId ? 0 : place.end ? pages.length - 1 : pageOf(pages, place);
  const now = slide === null ? null : (still.slides[slide] ?? null);
  // Between two parts (the song's opening): the page the next one is on.
  const goal = slide === null ? null : (now ?? still.slides.slice(slide).find((s) => s !== null) ?? null);
  const goalAt = goal ? goal.at : null;
  const goalPart = goal ? still.order[goal.at]! : null;
  const goalLine = goal?.line ?? 0;
  const goalPage = goalPart === null || !fit ? null : pageOf(pages, { part: goalPart, line: goalLine });
  // By the page, not the line: turned by hand, it stays until the next part.
  const wanted = goalPage === null || !following ? null : `${song.itemId}:${goalAt}:${goalPage}`;
  const went = useRef<string | null>(null);
  /** The part being sung when the page was turned away from it by hand: a new
   * text size, or the screen turned, may put it on another page. */
  const handAt = useRef<string | null>(null);
  const goalKey = `${song.itemId}:${goalAt}`;
  useEffect(() => {
    // Still being measured: neither a new place nor an old one.
    if (!fit || went.current === wanted) return;
    went.current = wanted;
    if (wanted !== null && handAt.current === goalKey) return;
    handAt.current = null;
    if (wanted !== null) setPlace({ itemId: song.itemId, part: goalPart!, line: goalLine });
  }, [fit, wanted, song.itemId, goalKey, goalPart, goalLine]);
  const reached = !following && marked && goalPage !== null && goalPage === page;
  useEffect(() => {
    if (reached) onReached?.();
  }, [reached, onReached]);

  const canBack = page > 0 || before !== undefined;
  const canOn = page < pages.length - 1 || after !== undefined;
  const turn = (by: 1 | -1) => {
    log?.({ type: "page", page: page + by, by: "hand" });
    const to = pages[page + by]?.[0]?.[0];
    if (to) {
      handAt.current = page + by === goalPage ? null : goalKey;
      setPlace({ itemId: song.itemId, part: to.part, line: to.from });
      onHand?.();
      return;
    }
    const other = by > 0 ? after : before;
    if (other === undefined) return;
    setPlace({ itemId: other, part: 0, line: 0, end: by < 0 });
    onSong(other);
  };

  // The page and its edges, where most swipes start; not the controls, whose
  // row of songs scrolls sideways itself. Nothing scrolls, so no line is held.
  const touchable = useRef<HTMLDivElement | null>(null);
  const sizes = fit ? reachOf(fit, scale, area.current?.clientHeight ?? 0) : undefined;
  useChartGestures(touchable, { scale, onScale, reach: sizes, onSwipe: turn, gliding: true });
  useEffect(() => {
    if (!reach) return;
    reach.current = sizes ?? null;
    return () => void (reach.current = null);
  });

  // --- controls ---
  const overlay = useRef<HTMLDivElement | null>(null);
  const [shown, setShown] = useState(true);
  const shownAt = useRef(-Infinity);
  const [touched, setTouched] = useState(0);
  const touch = () => setTouched((n) => n + 1);
  const gone = useRef(onControlsGone);
  gone.current = onControlsGone;
  const hide = useCallback(() => {
    setShown(false);
    // A button that was tapped still has the keys: a pedal mustn't press it, unseen.
    const on = document.activeElement;
    if (on instanceof HTMLElement && overlay.current?.contains(on)) on.blur();
    gone.current?.();
  }, []);
  useEffect(() => {
    if (hold) setShown(true);
  }, [hold]);
  useEffect(() => {
    if (!shown || hold) return;
    const t = setInterval(() => {
      // A menu that's open is being read, and a keyboard is still in there.
      const el = overlay.current;
      const on = document.activeElement;
      if (el?.querySelector("[aria-expanded=true]") || (on && el?.contains(on) && focusShown(on))) return;
      hide();
    }, CONTROLS_MS);
    return () => clearInterval(t);
  }, [shown, hold, touched, hide]);
  const onMiddle = () => {
    if (shown) return hide();
    shownAt.current = steadyNow();
    setShown(true);
  };

  // A page-turner pedal is a keyboard with these keys.
  const turnRef = useRef(turn);
  turnRef.current = turn;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const on = e.target;
      if (on instanceof Element && on.closest("input, textarea, select, [role=dialog]")) return;
      const by = ["ArrowRight", "ArrowDown", "PageDown"].includes(e.key) ? 1 : ["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key) ? -1 : 0;
      if (!by) return;
      e.preventDefault();
      if (!e.repeat) turnRef.current(by);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The first slide on the page, for Listen to begin from.
  const reading =
    page === 0
      ? 0
      : ((pages[page] ?? [])
          .flat()
          .map((p) => still.slides.findIndex((s) => s !== null && still.order[s.at] === p.part && s.line >= p.from))
          .find((i) => i >= 0) ?? 0);
  const singing = marked && now && place.itemId === song.itemId ? now.at : null;
  const singingPart = singing === null ? null : still.order[singing]!;
  const sungSlide = singing === null ? null : slide;
  const logged = useRef<number | null>(null);
  useEffect(() => {
    if (!log || logged.current === sungSlide) return;
    logged.current = sungSlide;
    log({ type: "bar", on: sungSlide !== null, slide: sungSlide });
  }, [log, sungSlide]);
  const keyText = songKey && (capo ? `capo ${capo}: ${transposeKey(songKey, -capo)} shapes` : null);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="still-chart" data-still-slide={reading}>
      <div ref={touchable} className="flex min-h-0 flex-1 flex-col" data-testid="still-page">
      <div className="flex items-baseline gap-4 px-5 pb-1 pt-3 text-[clamp(16px,2.2vmin,28px)]" onClick={onMiddle}>
        <h1 className="max-w-[40%] shrink-0 truncate text-[1.25em] font-semibold leading-tight">{song.title}</h1>
        <Order still={still} at={singing} />
        {/* Its room is always kept: the text is fitted to what's left. */}
        <span
          className={`w-[2em] shrink-0 text-right text-[0.875em] text-muted-foreground ${pages.length > 1 ? "" : "invisible"}`}
          data-testid={pages.length > 1 ? "page-number" : undefined}
        >
          <span aria-hidden>
            {page + 1}/{pages.length}
          </span>
          <span className="sr-only">
            Page {page + 1} of {pages.length}
          </span>
        </span>
        {songKey && showChords && (
          <span className="shrink-0 text-right">
            {keyText && <span className="mr-2 text-[0.875em] text-muted-foreground">{keyText}</span>}
            <span className="text-[1.25em] font-bold">{songKey}</span>
          </span>
        )}
      </div>
      <main className={`relative min-h-0 flex-1 select-none px-5 pt-2 ${goBack?.apart ? "pb-16" : "pb-4"}`} onClick={onMiddle}>
        <div ref={area} className="relative h-full">
          {parts.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">This song has no words yet.</p>
          ) : (
            <div
              // A touch belongs to what it began on. The words are drawn anew as
              // a pinch sizes them, and a finger on them would be lost.
              className="pointer-events-none grid h-full items-start"
              style={{ fontSize: fit?.size, columnGap: `${COLUMN_GAP}em`, gridTemplateColumns: `repeat(${fit?.columns ?? 1}, minmax(0, 1fr))` }}
              data-testid="song-words"
            >
              {(pages[page] ?? []).map((column, c) => (
                <div key={c} className="flex min-w-0 flex-col" style={{ rowGap: `${PART_GAP}em` }}>
                  {column.map((p) => (
                    <Part key={`${p.part}:${p.from}`} part={parts[p.part]!} from={p.from} to={p.to} showChords={showChords} singing={p.part === singingPart} />
                  ))}
                </div>
              ))}
            </div>
          )}
          {/* The same parts, never seen, to be measured. */}
          <div ref={measurer} className="invisible absolute left-0 top-0" aria-hidden data-testid="measure">
            {parts.map((p, i) => (
              <Part key={i} part={p} from={0} to={p.lines.length} showChords={showChords} />
            ))}
          </div>
        </div>
      </main>
      <Edge side="left" can={canBack} shown={shown} label={page > 0 ? "Previous page" : "Previous song"} onTurn={() => turn(-1)} />
      <Edge side="right" can={canOn} shown={shown} label={page < pages.length - 1 ? "Next page" : "Next song"} onTurn={() => turn(1)} />
      </div>
      {/* Over the chart, not in a row of their own: the text never moves for them. */}
      {badge && <div className="absolute bottom-2 left-5 z-10 rounded-full bg-background px-2 py-1 text-xs text-muted-foreground">{badge}</div>}
      {goBack && (
        <button
          type="button"
          className="absolute bottom-3 right-5 z-10 min-h-11 max-w-[45%] truncate rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-lg"
          onClick={goBack.go}
          data-testid="go-back"
        >
          {goBack.label}
        </button>
      )}
      {children}
      <div
        ref={overlay}
        className={`absolute inset-x-0 top-0 z-20 flex max-h-full flex-col bg-background transition-opacity duration-150 ${shown ? "" : "pointer-events-none opacity-0"}`}
        data-testid="chart-controls"
        data-shown={shown || undefined}
        // By a keyboard, not put there for one (the key chip, once answered).
        onFocus={(e) => {
          if (!focusShown(e.target)) return;
          setShown(true);
          touch();
        }}
        onPointerDown={touch}
        onKeyDown={(e) => {
          if (["PageDown", "PageUp"].includes(e.key) || e.key.startsWith("Arrow")) return;
          setShown(true);
          touch();
        }}
        onScrollCapture={touch}
        onClickCapture={(e) => {
          if (e.detail > 0 && steadyNow() - shownAt.current < APPEAR_MS) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        {controls}
      </div>
    </div>
  );
}

/** V1 C V2 C: what's played when, with where it is now. */
function Order({ still, at }: { still: StillSong; at: number | null }) {
  if (!still.named) return <span className="flex-1" />;
  return (
    <ol className="flex min-w-0 flex-1 flex-wrap gap-x-0.5 text-muted-foreground" aria-label="Order" data-testid="chart-order">
      {still.order.map((p, i) => (
        <li
          key={i}
          aria-current={i === at ? "true" : undefined}
          aria-label={still.parts[p]!.label}
          // Not bolder: a wider order could take another row, and the chart would shrink.
          className={`rounded px-1.5 ${i === at ? "bg-emerald-500/20 text-foreground" : ""}`}
        >
          {still.parts[p]!.short}
        </li>
      ))}
    </ol>
  );
}

function Part({ part, from, to, showChords, singing = false }: { part: StillPart; from: number; to: number; showChords: boolean; singing?: boolean }) {
  return (
    <section
      data-size-part
      data-singing={singing || undefined}
      aria-label={part.label || undefined}
      className="relative leading-snug before:absolute before:-left-2.5 before:inset-y-0 before:w-[3px] before:rounded-full before:bg-emerald-500 before:opacity-0 before:transition-opacity before:content-[''] data-[singing]:before:opacity-100"
    >
      <div data-size-head className={part.label ? "pb-[0.15em] text-[0.875em] font-semibold text-muted-foreground" : ""}>
        {part.label}
        {part.label && from > 0 && ", continued"}
      </div>
      {part.lines.slice(from, to).map((line, i) => (
        <div key={i} data-size-line>
          {line.heading && <div className="pt-[0.4em] text-[0.875em] font-semibold text-muted-foreground">{line.heading}</div>}
          <ChordLyrics text={line.text} chords={line.chords} showChords={showChords} chordClassName="font-bold text-sky-700 dark:text-sky-400" />
        </div>
      ))}
    </section>
  );
}

/** The text sizes that would look as it does now. It's as large as fits, so a
 * larger one shows only past the size on the page, and a smaller one, with the
 * song on one page already, only under it. */
function reachOf(fit: Fit, scale: number, height: number): ScaleReach {
  const larger = fit.size / SMALLEST;
  // As large as this scale allows: the next one up shows at once.
  const capped = fit.size > largestAt(height) * scale - 0.5;
  const smaller = fit.size / largestAt(height);
  return {
    larger: !capped && larger < LARGEST_SCALE ? Math.max(scale, larger) : scale,
    smaller: fit.pages.length === 1 && smaller > SMALLEST_SCALE ? Math.min(scale, smaller) : scale,
  };
}

/** A strip down the side that turns the page. Nothing to see until the controls
 * show. With nothing to turn to it's hidden, not gone: a finger may be on it. */
function Edge({ side, can, shown, label, onTurn }: { side: "left" | "right"; can: boolean; shown: boolean; label: string; onTurn: () => void }) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onTurn}
      className={`absolute bottom-0 top-14 z-10 flex w-[12%] items-center text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 ${side === "left" ? "left-0 justify-start" : "right-0 justify-end"} ${can ? "" : "invisible"}`}
      data-testid={`turn-${side}`}
    >
      <span className={`rounded-full bg-muted p-1.5 transition-opacity duration-150 ${shown ? "" : "opacity-0"}`}>
        <Icon className="size-6" aria-hidden />
      </span>
    </button>
  );
}

/** Focus put there by a keyboard, which would lose its place. */
function focusShown(el: Element): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    return false; // an older browser
  }
}

/** The last one that said the same, so that what's made from it stays too. */
function useSame<T>(value: T): T {
  const kept = useRef({ value, text: "" });
  return useMemo(() => {
    const text = JSON.stringify(value);
    if (text !== kept.current.text) kept.current = { value, text };
    return kept.current.value;
  }, [value]);
}

const NO_PAGES: Fit["pages"] = [[]];

/** Measures the parts and fits them to the space, before they're painted.
 * Null until then. */
function useFit(
  area: React.RefObject<HTMLDivElement | null>,
  measurer: React.RefObject<HTMLDivElement | null>,
  parts: StillPart[],
  scale: number,
  showChords: boolean,
): Fit | null {
  // The parts it was made for: another song's can't be drawn with these pages.
  const [fit, setFit] = useState<{ fit: Fit; parts: StillPart[] } | null>(null);
  const [resized, setResized] = useState(0);
  useEffect(() => {
    const again = () => setResized((n) => n + 1);
    // The app's own font, once it has loaded, is another width.
    let here = true;
    void document.fonts?.ready.then(() => here && again());
    const el = area.current;
    if (!el || typeof ResizeObserver === "undefined") return () => void (here = false);
    let size = `${el.clientWidth}:${el.clientHeight}`;
    const seen = new ResizeObserver(() => {
      const next = `${el.clientWidth}:${el.clientHeight}`;
      if (next === size) return;
      size = next;
      again();
    });
    seen.observe(el);
    return () => {
      here = false;
      seen.disconnect();
    };
  }, [area]);

  useLayoutEffect(() => {
    const box = area.current;
    const el = measurer.current;
    if (!box || !el) return;
    const lines = [...el.querySelectorAll<HTMLElement>("[data-size-line]")];
    const drawn = [...el.querySelectorAll<HTMLElement>("[data-size-part]")].map((p) => ({
      head: p.querySelector<HTMLElement>("[data-size-head]")!,
      lines: [...p.querySelectorAll<HTMLElement>("[data-size-line]")],
    }));
    const height = (e: Element) => e.getBoundingClientRect().height;
    // Each line's own width, unbroken.
    const AT = 20;
    el.style.width = "10000px";
    el.style.fontSize = `${AT}px`;
    for (const l of lines) l.style.width = "max-content";
    const natural = lines.map((l) => l.getBoundingClientRect().width / AT);
    for (const l of lines) l.style.width = "";
    const smallest = SMALLEST * scale;
    const next = fitParts({
      width: box.clientWidth,
      height: box.clientHeight,
      smallest,
      largest: Math.max(smallest, largestAt(box.clientHeight) * scale),
      natural,
      measure: (width, size): PartSize[] => {
        el.style.width = `${width}px`;
        el.style.fontSize = `${size}px`;
        return drawn.map((p) => ({ head: height(p.head), lines: p.lines.map(height) }));
      },
    });
    el.style.width = "0";
    setFit({ fit: next, parts });
  }, [area, measurer, parts, scale, showChords, resized]);

  return fit?.parts === parts ? fit.fit : null;
}
