/**
 * How one person reads a chord chart, kept on their device: text size,
 * chords on or off, and a guitarist's capo. And the key menu: the key the
 * song is played in (the leader moves it for everyone, live) and this
 * device's capo. Shared by the band screens and the web app's song page.
 */

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

import { clampTranspose } from "@/lib/band/protocol";
import { parseChord, transposeKey } from "@/lib/chords/chord";

export interface DevicePrefs {
  /** Text scale, 0.7–2. */
  scale: number;
  showChords: boolean;
  /** Guitarist's capo: chords are shown as the shapes to play. */
  capo: number;
}

const DEFAULT_PREFS: DevicePrefs = { scale: 1, showChords: true, capo: 0 };

function loadPrefs(key: string): DevicePrefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<DevicePrefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(key: string, p: DevicePrefs) {
  try {
    localStorage.setItem(key, JSON.stringify(p));
  } catch {
    // private browsing — prefs just won't survive a reload
  }
}

/** This device's way of reading charts, kept under `storageKey`. */
export function useDevicePrefs(storageKey: string): [DevicePrefs, (patch: Partial<DevicePrefs>) => void] {
  const [prefs, setPrefs] = useState(() => loadPrefs(storageKey));
  const update = (patch: Partial<DevicePrefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      savePrefs(storageKey, next);
      return next;
    });
  return [prefs, update];
}

/** Text size and chords on or off. */
export function ReadingControls({
  prefs,
  onChange,
  hasChords = true,
}: {
  prefs: DevicePrefs;
  onChange: (p: Partial<DevicePrefs>) => void;
  /** A song with no chords has no switch for them. */
  hasChords?: boolean;
}) {
  const btn = "rounded-md border border-border px-3 py-1.5 text-sm [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11";
  return (
    <>
      <span className="flex items-center gap-1.5">
        Text
        <button type="button" className={btn} aria-label="Smaller text" onClick={() => onChange({ scale: Math.max(0.7, +(prefs.scale - 0.1).toFixed(1)) })}>
          A−
        </button>
        <button type="button" className={btn} aria-label="Larger text" onClick={() => onChange({ scale: Math.min(2, +(prefs.scale + 0.1).toFixed(1)) })}>
          A+
        </button>
      </span>
      {hasChords && (
        <button
          type="button"
          className={`${btn} ${prefs.showChords ? "border-sky-500/50 bg-sky-500/10 text-sky-800 dark:text-sky-300" : "text-muted-foreground"}`}
          onClick={() => onChange({ showChords: !prefs.showChords })}
          aria-pressed={prefs.showChords}
          data-testid="toggle-chords"
        >
          Chords
        </button>
      )}
    </>
  );
}

/** The 12 keys a song can move to, each spelled as a band would write it, with the transpose to get there. */
export function keyChoices(writtenKey: string): { key: string; semitones: number }[] {
  const out: { key: string; semitones: number; pc: number }[] = [];
  for (let t = -5; t <= 6; t++) {
    const k = transposeKey(writtenKey, t);
    out.push({ key: k, semitones: t, pc: parseChord(k)?.root ?? 0 });
  }
  return out.sort((a, b) => a.pc - b.pc).map(({ key, semitones }) => ({ key, semitones }));
}

/**
 * The key, as a button: drops down the key the song is played in and this
 * device's capo. Hangs from the nearest positioned ancestor's right edge.
 */
export function KeyMenu({
  title,
  writtenKey,
  playedKey,
  capo,
  onCapo,
  onTranspose,
  keyNote,
}: {
  title: string;
  /** The key the chart is written in; null: only the capo to choose. */
  writtenKey: string | null;
  /** The key it's played in now. */
  playedKey: string | null;
  capo: number;
  /** This device's capo (a guitarist's own; nobody else sees it). */
  onCapo: (capo: number) => void;
  /** Move the song to another key; without it the keys are shown, not chosen. */
  onTranspose?: (semitones: number) => void;
  /** Said beside the keys: who sets them ("set by the worship leader", "just for you"). */
  keyNote?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const key = playedKey;
  const shapes = key && capo ? transposeKey(key, -capo) : null;
  const pill = "rounded-md border px-2 py-1.5 text-center text-sm [@media(pointer:coarse)]:min-h-11";
  return (
    <div ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 rounded-md px-1.5 py-1 text-right leading-tight hover:bg-muted"
        aria-expanded={open}
        aria-label={key ? `Key ${key} — change key or capo` : "Capo"}
        data-testid="key-button"
      >
        <span>
          <span className="block text-[1.25em] font-bold" data-testid="band-key">
            {key ?? "Key"}
          </span>
          {shapes && (
            <span className="block text-[0.7em] text-muted-foreground">
              capo {capo}: {shapes} shapes
            </span>
          )}
        </span>
        <ChevronDown className="size-4 text-muted-foreground" />
      </button>
      {open && (
        <div
          className="absolute right-2 top-full z-30 mt-1 w-72 max-w-[calc(100%-1rem)] rounded-lg border border-border bg-background p-3 text-sm shadow-xl"
          data-testid="key-menu"
        >
          {writtenKey && (
            <>
              <div className="mb-1.5 text-xs text-muted-foreground">
                <div className="truncate">Key for {title}</div>
                {keyNote && <div className="text-[0.95em] italic">{keyNote}</div>}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {keyChoices(writtenKey).map((c) => {
                  const current = c.key === key;
                  return (
                    <button
                      key={c.key}
                      type="button"
                      disabled={!onTranspose}
                      onClick={() => {
                        onTranspose?.(clampTranspose(c.semitones));
                        setOpen(false);
                      }}
                      className={`${pill} flex h-11 flex-col items-center justify-center leading-none ${
                        current ? "border-emerald-500 bg-emerald-500/15 font-semibold" : "border-border"
                      } ${onTranspose ? "" : "opacity-60"}`}
                      aria-pressed={current}
                      data-testid="key-choice"
                    >
                      {c.key}
                      {c.semitones === 0 && <span className="mt-0.5 block text-[10px] font-normal text-muted-foreground">written</span>}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <div className="mb-1.5 mt-3 flex items-baseline justify-between text-xs text-muted-foreground">
            <span>Capo (this device only)</span>
            {shapes && <span>play {shapes} shapes</span>}
          </div>
          <div className="grid grid-cols-8 gap-1">
            {Array.from({ length: 8 }, (_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => onCapo(i)}
                className={`${pill} px-0 ${i === capo ? "border-emerald-500 bg-emerald-500/15 font-semibold" : "border-border"}`}
                aria-pressed={i === capo}
                aria-label={i === 0 ? "No capo" : `Capo ${i}`}
                data-testid="capo-choice"
              >
                {i === 0 ? "–" : i}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
