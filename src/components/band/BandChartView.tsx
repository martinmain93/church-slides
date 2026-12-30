/**
 * The band chart: a service's songs as a musician reads them, practising at
 * home or following the service live. One view for both (docs/roadmap/
 * BAND_CHART.md), so practice looks and feels like Sunday:
 *
 * - **Live** (`slideIdx` given): the slide on screen is highlighted and kept
 *   in view; the leader can put a slide up, blank and change the key. The
 *   band screen (`BandView`) feeds it from the live socket.
 * - **Practice** (no `slideIdx`): you move through the service yourself, and
 *   may try another key, just for you. The web app feeds it from the library.
 *
 * Text size, chords on or off and a capo are this device's, in both.
 *
 * On a tablet or larger the chart stands still, in columns (`StillChart`), and
 * these controls show on a tap. A phone, and the leader's screen, scroll.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Monitor, MonitorOff } from "lucide-react";

import { KeyMenu, ReadingControls, useDevicePrefs } from "@/components/band/ChartControls";
import { KeyBadge } from "@/components/KeyBadge";
import { KeyChip } from "@/components/band/KeyChip";
import { DOUBLE_TAP_MS, useConfirmTap } from "@/components/band/LeaderSheets";
import { SongChart } from "@/components/band/SongChart";
import { StillChart, useLargeScreen, useSungSlide } from "@/components/band/StillChart";
import { useChartGestures, type ScaleReach } from "@/lib/band/chartGestures";
import { glideScrollLeft } from "@/lib/band/glide";
import type { BandSong } from "@/lib/band/protocol";
import { stillSong } from "@/lib/band/stillChart";
import type { ConnectionStatus, Picked } from "@/lib/band/useBandConnection";
import { chartHasChords, displayKey } from "@/lib/chords/chart";
import { useGlide, type Glide } from "@/lib/practice/useGlide";
import { steadyNow } from "@/lib/steadyNow";

export interface BandChartProps {
  songs: BandSong[];
  /** The song shown (-1: none yet). */
  songIdx: number;
  /** Live: the slide on screen. Absent: practice. */
  slideIdx?: number;
  /** Where this device keeps its reading settings. */
  prefsKey: string;
  /** Live: how the connection is. */
  status?: ConnectionStatus;
  /** Live: the projector is blanked. */
  blanked?: boolean;
  /** Leader, live: blank the projector, or bring the lyrics back. */
  onBlank?: (on: boolean) => void;
  /** Leader, live: the blank button was just tapped, and it isn't done yet. */
  blanking?: boolean;
  /** Move the song to another key: the leader's for everyone, or yours in practice. */
  onTranspose?: (semitones: number) => void;
  /** Said beside the keys: who sets them. */
  keyNote?: string;
  /** Leader, live: put this slide on the projector. */
  onPickSlide?: (slideIdx: number) => void;
  /** Leader, live: what was just tapped, until it's on the projector. */
  picked?: Picked | null;
  /** The strip of the service's songs, to move between them. Live, the
   * leader's: a tap mid-song asks again before leaving. */
  strip?: { onGo: (itemId: string) => void; onAsk?: () => void; failed?: boolean; confirmMidSong?: boolean; onAllSongs?: () => void };
  /** The leader's screen: always the chart to tap a slide on. */
  leader?: boolean;
  /** A connection notice: on a still chart it stays with the controls gone. */
  notice?: ReactNode;
  /** Above the header (the way back, Follow live). */
  above?: ReactNode;
  /** Under that, or on a still chart always in sight (Live now: Follow). */
  banner?: ReactNode;
  /** On a still chart: a word that has to stay in sight with the controls gone. */
  badge?: ReactNode;
  /** Something above needs an answer: on a still chart, it doesn't hide. */
  keepControls?: boolean;
  /** Under the header (the leader's set and library sheets). */
  afterHeader?: ReactNode;
  /** In the settings panel, after text size and chords. */
  settingsExtra?: ReactNode;
  /** Before the song strip (the leader's PIN). */
  beforeStrip?: ReactNode;
  /** Practice: what to show above a song's chart (its order, its credits).
   * `still`: the order is on the page already. */
  songInfo?: (song: BandSong, still: boolean) => ReactNode;
  /** Practice: what to show after a song's last line. */
  afterSong?: ReactNode;
  /** Practice: glide with the singing. */
  glide?: Glide;
  /** Practice, listening: the key the song is being played in, as semitones up
   * from its chart (0-11). Null or absent: not known. */
  playedShift?: number | null;
  /** Shown instead of the chart when there's nothing to show yet. */
  empty?: ReactNode;
  /** Under the chart (the jump-hold bar, an error). */
  footer?: ReactNode;
  className?: string;
}

export function BandChartView({
  songs,
  songIdx,
  slideIdx,
  prefsKey,
  status,
  blanked = false,
  onBlank,
  blanking = false,
  onTranspose,
  keyNote,
  onPickSlide,
  picked = null,
  strip,
  leader = false,
  notice,
  above,
  keepControls = false,
  banner,
  badge,
  afterHeader,
  settingsExtra,
  beforeStrip,
  songInfo,
  afterSong,
  glide,
  playedShift = null,
  empty,
  footer,
  className = "h-screen supports-[height:100dvh]:h-[100dvh]",
}: BandChartProps) {
  const [prefs, setPrefs] = useDevicePrefs(prefsKey);
  const [showSettings, setShowSettings] = useState(false);
  /** Keys already offered (`KeyChip`), by song, for as long as the chart is open. */
  const [answeredKeys, setAnsweredKeys] = useState<Record<string, readonly number[]>>({});
  const live = slideIdx !== undefined;
  const answered = (itemId: string, key: number) => setAnsweredKeys((a) => ({ ...a, [itemId]: [...(a[itemId] ?? []), key] }));
  const large = useLargeScreen();
  const still = large && !leader && !empty;
  // Live, on a still chart: another song, turned to by hand while the service
  // is on this one. The service moving on brings it back.
  const [turnedTo, setTurnedTo] = useState<string | null>(null);
  const onSong: BandSong | undefined = songIdx >= 0 ? songs[songIdx] : undefined;
  const livePart = useMemo(
    () => (still && live && onSong ? (stillSong(onSong, false).slides[slideIdx]?.at ?? null) : null),
    [still, live, onSong, slideIdx],
  );
  const liveId = live ? onSong?.itemId : undefined;
  useEffect(() => setTurnedTo(null), [liveId, livePart, still]);
  const turnedIdx = still && live && turnedTo !== null ? songs.findIndex((s) => s.itemId === turnedTo) : -1;
  const shownIdx = turnedIdx >= 0 ? turnedIdx : songIdx;
  const away = shownIdx !== songIdx;
  const song: BandSong | undefined = shownIdx >= 0 ? songs[shownIdx] : undefined;
  const nextSong = shownIdx >= 0 ? songs[shownIdx + 1] : undefined;
  const main = useRef<HTMLElement | null>(null);
  const reach = useRef<ScaleReach | null>(null);
  useGlide(main, still ? undefined : glide);
  const sung = useSungSlide(still && !live ? song : undefined, glide);
  // The scrolling chart's; a still one has its own. Live, the service says
  // which song it is: only a practice swipes between them.
  useChartGestures(main, {
    scale: prefs.scale,
    onScale: (scale) => setPrefs({ scale }),
    gliding: glide?.following ?? false,
    at: slideIdx,
    onSwipe: !live && strip ? (by) => songs[songIdx + by] && strip.onGo(songs[songIdx + by]!.itemId) : undefined,
    layout: still && song !== undefined,
  });
  // Practice: another song opens at its top, not as far down as the last one.
  const songKey = live ? undefined : song?.itemId;
  useLayoutEffect(() => {
    if (songKey !== undefined && main.current) main.current.scrollTop = 0;
  }, [songKey]);
  // Room below the last line, so it can come up to where the eye is. Kept once
  // Listen is off: taken away, a page near its end would jump back up.
  const [roomFor, setRoomFor] = useState<string>();
  if (glide && songKey !== undefined && roomFor !== songKey) setRoomFor(songKey);
  const room = Boolean(glide) || (songKey !== undefined && roomFor === songKey);
  const midSong = Boolean(song && live && slideIdx > 0 && slideIdx < song.slides.length - 1);

  const ignoreSlip = useSlipGuard(live && !still);

  const controls = (underAbove: ReactNode) => (
    <>
      {above}
      {underAbove}
      <Header
        song={song}
        nextSong={nextSong}
        onNext={!live && strip && nextSong ? () => strip.onGo(nextSong.itemId) : undefined}
        alone={!live && songs.length === 1}
        status={status}
        capo={prefs.capo}
        onCapo={(capo) => setPrefs({ capo })}
        onTranspose={
          onTranspose &&
          ((n) => {
            // choosing a key by hand answers for the one being played
            if (song && playedShift !== null) answered(song.itemId, playedShift);
            onTranspose(n);
          })
        }
        keyNote={keyNote}
        blanked={blanked}
        onSettings={() => setShowSettings((v) => !v)}
        onBlank={onBlank}
        blanking={blanking}
      />
      {afterHeader}
      {showSettings && (
        <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/40 px-4 py-3 text-sm">
          <ReadingControls prefs={prefs} reach={reach} onChange={setPrefs} hasChords={!!song?.chart && chartHasChords(song.chart)} />
          {settingsExtra}
        </div>
      )}
      {beforeStrip}
      {/* A leader's strip shows even before the first song: "All songs" is
          the way to add it. */}
      {strip && (songs.length > 0 || strip.onAllSongs) && (
        <SongStrip
          songs={songs}
          currentIdx={songIdx}
          live={live}
          pickedId={picked && picked.itemId !== song?.itemId ? picked.itemId : undefined}
          midSong={(strip.confirmMidSong ?? false) && midSong}
          onGo={strip.onGo}
          onAsk={strip.onAsk}
          failed={strip.failed}
          onAllSongs={strip.onAllSongs}
        />
      )}
    </>
  );
  // before the chart, for a keyboard: it must not go through the song to reach it
  const keyChip = glide && song && onTranspose && prefs.showChords && (
    <KeyChip
      key={song.itemId}
      song={song}
      played={playedShift}
      capo={prefs.capo}
      answered={answeredKeys[song.itemId] ?? []}
      onAnswered={(k) => answered(song.itemId, k)}
      onTranspose={onTranspose}
    />
  );

  if (still && song) {
    const goSong = live ? (itemId: string) => setTurnedTo(itemId === liveId ? null : itemId) : strip?.onGo;
    return (
      <div className={`flex flex-col bg-background text-foreground ${className}`} style={{ fontSize: "16px" }}>
        {notice}
        {banner}
        <StillChart
          song={song}
          // What the player sees: the song's key, then back down by the capo.
          shift={song.transpose - prefs.capo}
          songKey={displayKey(song.chart, song.transpose)}
          capo={prefs.capo}
          showChords={prefs.showChords}
          scale={prefs.scale}
          onScale={(scale) => setPrefs({ scale })}
          reach={reach}
          slide={live ? (away ? null : slideIdx) : glide ? (sung?.slide ?? null) : null}
          marked={live || (sung?.words ?? false)}
          following={live || !glide || glide.following}
          onHand={glide?.onHand}
          onReached={glide?.onReached}
          before={goSong && songs[shownIdx - 1]?.itemId}
          after={goSong && nextSong?.itemId}
          onSong={(itemId) => goSong?.(itemId)}
          goBack={
            away && onSong
              ? { label: `Back to ${onSong.title}`, go: () => setTurnedTo(null), apart: true }
              : glide?.onFollow && glide.track && !glide.following
                ? { label: "Follow", go: glide.onFollow }
                : undefined
          }
          badge={status && status !== "live" ? statusDot(status) : badge}
          log={glide?.log}
          controls={
            // Only what's under the header scrolls: the key's menu hangs from it.
            <div className="flex min-h-0 flex-col border-b border-border">
              {controls(null)}
              {!live && (songInfo || afterSong) && (
                <div className="min-h-0 overflow-y-auto px-4 pb-3 pt-2 empty:hidden [&>*]:mx-0">
                  {songInfo?.(song, true)}
                  {afterSong}
                </div>
              )}
            </div>
          }
          onControlsGone={() => setShowSettings(false)}
          hold={keepControls || showSettings}
        >
          {keyChip}
        </StillChart>
        {footer}
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col bg-background text-foreground ${className}`}
      onClickCapture={ignoreSlip}
      style={{ fontSize: "16px" }}
    >
      {controls(
        <>
          {banner}
          {notice}
        </>,
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {keyChip}
        <main
          ref={main}
          // The sheet, not the title and songs above it: they'd fill a phone.
          style={{ fontSize: `${16 * prefs.scale}px` }}
          className={`min-h-0 flex-1 overflow-y-auto pt-3 ${live ? "px-4" : "px-1 sm:px-3"} ${glide ? "[overflow-anchor:none]" : ""} ${room ? "" : "pb-24"}`}
        >
          {song && !empty && !live && songInfo?.(song, false)}
          {song && !empty ? (
            <SongChart
              key={song.itemId}
              slides={song.slides}
              chart={song.chart}
              // What the player sees: the song's key, then back down by the capo.
              shift={song.transpose - prefs.capo}
              showChords={prefs.showChords}
              currentSlide={slideIdx}
              pickedSlide={picked && picked.itemId === song.itemId ? (picked.slideIdx ?? 0) : undefined}
              onPick={onPickSlide}
            />
          ) : (
            empty
          )}
          {song && !empty && !live && afterSong}
          {!empty && !live && strip && nextSong && <NextSong song={nextSong} onGo={() => strip.onGo(nextSong.itemId)} />}
          {/* Of the chart, not the screen, so the last line never leaves it. Not
              padding: that would hold the chart open, over what's below it. */}
          {room && <div className="h-[70%]" aria-hidden />}
        </main>
      </div>
      {footer}
    </div>
  );
}

/** A tapped slide scrolls to the top, and a sheet closes, within this long. */
const PAGE_MOVES_MS = 700;
/** Fingers don't land twice on the very same point. */
const SAME_SPOT_PX = 30;

/**
 * Live: the second tap of a double tap, when the page has moved under the
 * finger and it would land on something else (the slide after the one tapped,
 * or the page behind a sheet that just closed). For `onClickCapture`.
 */
function useSlipGuard(live: boolean) {
  const last = useRef<{ at: number; x: number; y: number; on: Element | null } | null>(null);
  return (e: React.MouseEvent) => {
    if (!live || e.detail === 0) return; // from the keyboard
    const now = steadyNow();
    const on = (e.target as Element).closest("button, [role=button]");
    const l = last.current;
    if (l && l.on && on !== l.on && now - l.at < PAGE_MOVES_MS && Math.hypot(e.clientX - l.x, e.clientY - l.y) < SAME_SPOT_PX) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    last.current = { at: now, x: e.clientX, y: e.clientY, on };
  };
}

export function statusDot(status: ConnectionStatus, tight = false) {
  const cls =
    status === "live" ? "bg-emerald-500" : status === "connecting" ? "bg-amber-400" : "bg-red-500 animate-pulse";
  const label = status === "live" ? "Connected" : status === "connecting" ? "Connecting" : "Reconnecting…";
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title={label}>
      <span className={`inline-block h-2.5 w-2.5 rounded-full ${cls}`} />
      {status !== "live" && <span className={tight ? "max-sm:sr-only" : undefined}>{label}</span>}
    </span>
  );
}

function Header({
  song,
  nextSong,
  onNext,
  alone = false,
  status,
  capo,
  onCapo,
  onTranspose,
  keyNote,
  blanked,
  onSettings,
  onBlank,
  blanking,
}: {
  song: BandSong | undefined;
  nextSong: BandSong | undefined;
  /** Practice: go to the next song. */
  onNext?: () => void;
  /** Practice: one song on its own. */
  alone?: boolean;
  status?: ConnectionStatus;
  capo: number;
  /** This device's capo (a guitarist's own; nobody else sees it). */
  onCapo: (capo: number) => void;
  onTranspose?: (semitones: number) => void;
  keyNote?: string;
  blanked: boolean;
  onSettings: () => void;
  /** Leader only: blank the projector, or bring the lyrics back. */
  onBlank?: (on: boolean) => void;
  blanking: boolean;
}) {
  // A double tap is one: the second would undo the first.
  const lastBlank = useRef(Number.NEGATIVE_INFINITY);
  const key = song ? displayKey(song.chart, song.transpose) : null;
  // One song on its own (practising it from the library) has no next.
  // Blanked, that's what matters: on a phone there's no room for both.
  const next = blanked ? "" : nextSong ? `Next: ${nextSong.title}` : song && !alone ? "Last song" : "";
  return (
    // `relative`: the key menu hangs from the header's right edge, not the
    // key's — on a phone the key sits mid-header and a menu aligned to it
    // ran off the left of the screen.
    <header className="relative flex items-center gap-3 border-b border-border px-4 py-2 sm:px-6">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[1.25em] font-semibold leading-tight">{song?.title ?? "—"}</div>
        <div className="truncate text-[0.875em] text-muted-foreground">
          {onNext ? (
            <button type="button" className="underline-offset-2 hover:text-foreground hover:underline" onClick={onNext} data-testid="next-song">
              {next}
            </button>
          ) : (
            next
          )}
          {blanked && <span className="rounded bg-muted px-1.5 py-0.5 text-foreground">Blanked</span>}
        </div>
      </div>
      {/* No chords, nothing to change key or capo for. */}
      {song?.chart && chartHasChords(song.chart) && (
        <KeyMenu
          title={song.title}
          writtenKey={song.chart?.key ?? null}
          playedKey={key}
          capo={capo}
          onCapo={onCapo}
          onTranspose={onTranspose}
          keyNote={keyNote}
        />
      )}
      {/* The leader's phone has no room for the word beside Blank. */}
      {status && statusDot(status, onBlank !== undefined)}
      {onBlank && (
        <button
          type="button"
          onClick={() => {
            const now = steadyNow();
            if (now - lastBlank.current < DOUBLE_TAP_MS) return;
            lastBlank.current = now;
            onBlank(!blanked);
          }}
          className={`flex min-h-11 items-center gap-1.5 rounded-md border px-2 py-1.5 text-sm ${
            blanked ? "bg-amber-400/20" : ""
          } ${blanking ? "border-emerald-500" : blanked ? "border-amber-400" : "border-border"}`}
          aria-pressed={blanked}
          data-waiting={blanking || undefined}
          title={blanked ? "Put the lyrics back on the screen" : "Blank the screen"}
          data-testid="leader-blank"
        >
          {blanked ? <Monitor className="size-5" /> : <MonitorOff className="size-5" />}
          {blanked ? "Show" : "Blank"}
        </button>
      )}
      <button
        type="button"
        onClick={onSettings}
        className="rounded-md bg-foreground/[0.05] px-2.5 py-1.5 text-sm hover:bg-foreground/[0.1] transition-colors [@media(pointer:coarse)]:min-h-11"
        aria-label="Display settings"
      >
        Aa
      </button>
    </header>
  );
}

/** Practice, after the last line: on to the next song without scrolling back up. */
function NextSong({ song, onGo }: { song: BandSong; onGo: () => void }) {
  const key = displayKey(song.chart, song.transpose);
  return (
    <div className="mx-3 mt-10 max-w-3xl border-t border-border pt-4">
      <button
        type="button"
        onClick={onGo}
        className="-mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-accent/40"
        data-testid="next-song-end"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[0.875em] text-muted-foreground">Next</span>
          <span className="block truncate">{song.title}</span>
        </span>
        {key && <KeyBadge songKey={key} className="size-7" />}
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
    </div>
  );
}

/** The service's songs in a row: the current one kept in the middle. */
function SongStrip({
  songs,
  currentIdx,
  live,
  pickedId,
  midSong,
  onGo,
  onAsk,
  failed,
  onAllSongs,
}: {
  songs: BandSong[];
  currentIdx: number;
  /** Green is what's on the projector; practising, the song open is only chosen. */
  live: boolean;
  /** Live: the song just tapped, until it's on the projector. */
  pickedId?: string;
  /** Live, mid-song: a tap asks again before leaving. */
  midSong: boolean;
  /** It asked. */
  onAsk?: () => void;
  /** A tap didn't go through: leave the song to tap again where it is. */
  failed?: boolean;
  onGo: (itemId: string) => void;
  /** Open the whole set (and from there, the library). */
  onAllSongs?: () => void;
}) {
  const confirm = useConfirmTap(midSong);

  // Each song change brings the current song to the middle of the strip, so
  // it stays in view while moving through the set. Between changes the
  // strip is the reader's to scroll.
  const strip = useRef<HTMLDivElement | null>(null);
  const toCurrent = () => {
    const el = strip.current;
    const btn = el?.querySelector<HTMLElement>("[aria-current]");
    if (!el || !btn) return;
    const max = el.scrollWidth - el.clientWidth;
    const left = btn.offsetLeft - (el.clientWidth - btn.offsetWidth) / 2;
    return glideScrollLeft(el, Math.max(0, Math.min(max, left)));
  };
  useEffect(toCurrent, [currentIdx]);
  // Asking, or waiting to go (maybe tapped in All songs): only as far as it
  // takes to see it, so it stays under the finger. And back, once that's over.
  const { armed } = confirm;
  const away = useRef(false);
  useEffect(() => {
    const el = strip.current;
    if (!armed && !pickedId) {
      if (!away.current || failed) return;
      away.current = false;
      return toCurrent();
    }
    away.current = true;
    const btn = el?.querySelector<HTMLElement>(armed ? "[data-armed]" : "[data-waiting]");
    if (!el || !btn) return;
    const right = btn.offsetLeft + btn.offsetWidth - el.clientWidth;
    if (right > el.scrollLeft) return glideScrollLeft(el, right, 200);
    if (btn.offsetLeft < el.scrollLeft) return glideScrollLeft(el, btn.offsetLeft, 200);
  }, [armed, pickedId, failed]);

  return (
    <section className="border-b border-border px-3 pb-1 pt-2" aria-label="Service">
      {/* `relative`: the songs' offsetLeft is measured from the strip. */}
      <div ref={strip} className="relative flex gap-2 overflow-x-auto pb-1" data-testid="palette-strip">
        {songs.map((s, i) => {
          const isCurrent = i === currentIdx;
          const asking = confirm.armed === s.itemId;
          const key = displayKey(s.chart, s.transpose);
          return (
            <button
              key={s.itemId}
              type="button"
              data-testid="palette-song"
              aria-current={isCurrent ? "true" : undefined}
              data-armed={asking || undefined}
              data-waiting={(s.itemId === pickedId && !asking) || undefined}
              onClick={() => {
                // Only to take back a tap on another one.
                if (isCurrent && !midSong && !pickedId) return;
                if (confirm.tap(s.itemId)) onGo(s.itemId);
                else onAsk?.();
              }}
              className={[
                "min-w-[9em] shrink-0 rounded-lg border px-3 py-2 text-left text-[0.9em] leading-tight",
                asking
                  ? "border-amber-400 bg-amber-400/20"
                  : isCurrent
                    ? live
                      ? "border-emerald-500 bg-emerald-500/15"
                      : "border-transparent bg-primary text-primary-foreground"
                    : s.itemId === pickedId
                      ? "border-emerald-500"
                      : "border-transparent bg-card",
              ].join(" ")}
            >
              {asking ? (
                <div className="flex h-[1.7em] items-center text-[0.75em] font-semibold text-amber-800 dark:text-amber-300">Tap again to go</div>
              ) : (
                <div className="flex h-[1.7em] items-center justify-between text-[0.875em] opacity-80">
                  {i + 1}
                  {key && <KeyBadge songKey={key} className="size-[1.7em] text-[1em]" />}
                </div>
              )}
              <div className="mt-0.5 font-medium">{s.title}</div>
            </button>
          );
        })}
      </div>
      {onAllSongs && (
        <button
          type="button"
          onClick={onAllSongs}
          className="mt-1 flex w-full items-center justify-center rounded-md py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="All songs"
          title="All songs"
          data-testid="all-songs"
        >
          <ChevronDown className="size-5" />
        </button>
      )}
    </section>
  );
}
