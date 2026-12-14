/**
 * The one key picker (docs/roadmap/SONG_KEYS.md), used for a service's key,
 * the key a chart's chords are written in, and a song's keys that work.
 *
 *   Usual · G              ← the song's usual key (services only)
 *   Played  G  A  Bb       ← keys it's been played in, most used first
 *   ─────────────────
 *   twelve keys            ← in their colours; keys that work lit, the rest dimmed
 */

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { KeyBadge } from "@/components/KeyBadge";
import { KEY_CHOICES, keySignatureOptions, majorTonicPitchClass, transposeKey } from "@/lib/chords/chord";
import { keyRangeHolds, parseKeyRange, storedKeyRange, type PlayedKey } from "@/core/songKeys";
import { cn } from "@/lib/utils";

export function isMinorKey(key: string | null | undefined): boolean {
  return !!key && /^[A-G][#b]?m$/.test(key);
}

/** Same key, whatever the spelling. */
export function sameKey(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && isMinorKey(a) === isMinorKey(b) && majorTonicPitchClass(a) === majorTonicPitchClass(b);
}

/** A panel by a button, on the page's body: key badges live in narrow,
 * clipped, draggable columns. Closes on a click outside, Escape or a scroll. */
export function KeyPopover({
  anchor,
  onClose,
  width = 248,
  label,
  children,
}: {
  anchor: DOMRect;
  onClose: () => void;
  width?: number;
  label: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(200);
  // Its height once filled in (the song's history arrives after it opens).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setHeight(el.offsetHeight);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => setHeight(el.offsetHeight));
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  useEffect(() => {
    const opened = Date.now();
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // In a service, Escape would otherwise end it.
      e.stopPropagation();
      onClose();
    };
    const onScroll = (e: Event) => {
      if (Date.now() - opened > 250 && !ref.current?.contains(e.target as Node)) onClose();
    };
    // After the click that opened it.
    const t = setTimeout(() => document.addEventListener("mousedown", onDown));
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [onClose]);
  const below = anchor.bottom + 4;
  const top = below + height > window.innerHeight - 8 ? Math.max(8, anchor.top - height - 4) : below;
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      data-testid="key-picker"
      style={{ top, left: Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)), width }}
      className="fixed z-50 rounded-lg border border-border bg-background p-2 text-sm text-foreground shadow-xl"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <div className="px-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</div>;
}

/** The keys to choose from: twelve in the song's mode, or (`pairs`) each
 * major beside its relative minor, with a sharps/flats switch. */
function KeyGrid({
  minor,
  pairs,
  selected,
  range,
  marked,
  onPick,
}: {
  minor: boolean;
  pairs: boolean;
  selected: (key: string) => boolean;
  /** Keys that work: lit; the rest dimmed but still pickable. */
  range: string | null | undefined;
  /** Extra emphasis (the low end of a range being picked). */
  marked?: (key: string) => boolean;
  onPick: (key: string) => void;
}) {
  const r = parseKeyRange(range);
  const [flats, setFlats] = useState(true);
  const cell = (key: string) => {
    const on = selected(key);
    const dim = r !== null && !keyRangeHolds(r, key);
    return (
      <button
        key={key}
        type="button"
        role="menuitemradio"
        aria-checked={on}
        aria-label={dim ? `${key}, outside the keys that work` : key}
        data-testid={`key-option-${key}`}
        onClick={() => onPick(key)}
        className={cn(
          "flex items-center justify-center rounded-md py-1 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          on && "bg-accent ring-1 ring-ring/50",
          marked?.(key) && "ring-2 ring-primary",
          dim && "opacity-35 hover:opacity-100",
        )}
      >
        <KeyBadge songKey={key} className="size-7 text-[11px]" />
      </button>
    );
  };
  if (!pairs) {
    // The spellings bands use (Bb, not A#), and minor names for a minor song.
    const keys = KEY_CHOICES.map((major, pc) => (minor ? transposeKey("Cm", (pc + 9) % 12) : major));
    return <div className="grid grid-cols-4 gap-1">{keys.map(cell)}</div>;
  }
  return (
    <>
      <div className="grid grid-cols-4 gap-1">
        {keySignatureOptions(flats).map((o) => (
          <Fragment key={o.pc}>
            {cell(o.major)}
            {cell(o.minor)}
          </Fragment>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setFlats((f) => !f)}
        className="mt-1 w-full rounded-md px-2 py-0.5 text-right text-[11px] text-muted-foreground hover:text-foreground"
      >
        {flats ? "Show sharps" : "Show flats"}
      </button>
    </>
  );
}

/** Choose a service's key: Usual, the keys it's been played in, or any. */
export function ServiceKeyChoices({
  writtenKey,
  usualKey,
  played,
  range,
  shown,
  onChange,
}: {
  writtenKey: string | null;
  usualKey: string | null;
  played: PlayedKey[];
  range: string | null;
  shown: string | null;
  onChange: (key: string | null) => void;
}) {
  const modeKey = shown ?? usualKey ?? writtenKey;
  // The chart's own key needs no service key at all.
  const pick = (key: string) => onChange(sameKey(key, writtenKey) ? null : key);
  return (
    <div role="group" aria-label="Key for this service">
      <Heading>Key for this service</Heading>
      {usualKey && (
        <button
          type="button"
          role="menuitemradio"
          aria-checked={sameKey(shown, usualKey)}
          onClick={() => pick(usualKey)}
          data-testid="key-usual"
          className={cn(
            "mb-1 flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition-colors hover:bg-accent",
            sameKey(shown, usualKey) && "bg-accent",
          )}
        >
          <span className="text-muted-foreground">Usual</span>
          <KeyBadge songKey={usualKey} className="size-6 text-[11px]" />
        </button>
      )}
      {played.length > 1 && (
        <div className="mb-1 flex flex-wrap items-center gap-1 px-1.5" data-testid="key-played">
          <span className="mr-0.5 text-xs text-muted-foreground">Played</span>
          {played.slice(0, 5).map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => pick(p.key)}
              title={`${p.key}: ${p.count} ${p.count === 1 ? "time" : "times"}`}
              className="rounded-full hover:ring-1 hover:ring-ring"
            >
              <KeyBadge songKey={p.key} className="size-6 text-[11px]" />
            </button>
          ))}
        </div>
      )}
      {(usualKey || played.length > 1) && <div className="my-1.5 border-t border-border" />}
      <KeyGrid minor={isMinorKey(modeKey)} pairs={false} selected={(k) => sameKey(k, shown)} range={range} onPick={pick} />
    </div>
  );
}

/** Relabel the key a chart's chords are written in (no chord moves). */
export function WrittenKeyChoices({
  value,
  onChange,
  title = "Chords written in",
  clearable = true,
}: {
  value: string | null;
  onChange: (key: string | null) => void;
  /** "Transpose chords to" when picking moves the chords. */
  title?: string;
  clearable?: boolean;
}) {
  return (
    <div role="group" aria-label={title}>
      <Heading>{title}</Heading>
      <KeyGrid minor={false} pairs selected={(k) => k === value} range={null} onPick={onChange} />
      {value && clearable && (
        <button
          type="button"
          onClick={() => onChange(null)}
          className="mt-1 w-full rounded-md border-t border-border px-2 py-1 text-center text-[11px] text-muted-foreground hover:bg-accent/40 hover:text-foreground"
        >
          Clear key
        </button>
      )}
    </div>
  );
}

/** Pick keys that work: the lowest, then the highest. */
export function KeyRangeChoices({
  value,
  minor,
  onChange,
}: {
  value: string | null;
  minor: boolean;
  onChange: (range: string | null) => void;
}) {
  const [low, setLow] = useState<string | null>(null);
  return (
    <div role="group" aria-label="Keys that work">
      <Heading>{low ? `From ${low} up to…` : "Keys that work: lowest first"}</Heading>
      <KeyGrid
        minor={minor}
        pairs={false}
        selected={() => false}
        range={low ? null : value}
        marked={(k) => sameKey(k, low)}
        onPick={(k) => {
          if (!low) setLow(k);
          else onChange(storedKeyRange({ low, high: k }));
        }}
      />
      <div className="mt-1 flex gap-1 border-t border-border pt-1">
        {low && (
          <button
            type="button"
            onClick={() => onChange(low)}
            className="flex-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent/40 hover:text-foreground"
          >
            Just {low}
          </button>
        )}
        {value && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="flex-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent/40 hover:text-foreground"
          >
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

/** "Played in G ×6 · A ×2 · last 7 Dec": nothing until there's history. */
export function PlayedInLine({ played, className }: { played: PlayedKey[]; className?: string }) {
  if (played.length === 0) return null;
  const last = Math.max(...played.map((p) => p.last_at));
  const day = new Date(last).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return (
    <p className={cn("text-xs text-muted-foreground", className)} data-testid="played-in">
      Played in {played.map((p) => `${p.key} ×${p.count}`).join(" · ")} · last {day}
    </p>
  );
}

