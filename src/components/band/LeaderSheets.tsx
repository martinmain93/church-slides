/**
 * The leader's full-screen pickers: the whole set at a glance, and a search
 * over the entire library for a song that isn't in the set.
 */

import { useEffect, useMemo, useState, useRef } from "react";
import { steadyNow } from "@/lib/steadyNow";
import type { Adding } from "@/lib/band/useBandConnection";
import { flushSync } from "react-dom";
import { ArrowLeft, Library, X } from "lucide-react";

import type { BandSong } from "@/lib/band/protocol";
import {
  buildLibraryIndex,
  matchingLine,
  recentSongs,
  searchLibrary,
  type LibrarySong,
} from "@/lib/band/librarySearch";
import { fitsNext } from "@/lib/band/fitsNext";
import { displayKey } from "@/lib/chords/chart";
import { KeyBadge } from "@/components/KeyBadge";
import { Skeleton } from "@/components/ui/skeleton";

/** Two taps this close together are one, by accident. */
export const DOUBLE_TAP_MS = 400;

/**
 * Tap-to-go with a guard: leaving a song part-way through blanks the screen,
 * so mid-song the first tap only arms the button and the second one goes.
 * An armed button (mark it `data-armed`) disarms itself after a few seconds,
 * or when anything else is tapped.
 */
export function useConfirmTap(midSong: boolean) {
  const [armed, setArmed] = useState<string | null>(null);
  const armedAt = useRef(0);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), 4000);
    // A tap on anything else is an answer too: no.
    const elsewhere = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.("[data-armed]")) setArmed(null);
    };
    document.addEventListener("click", elsewhere, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener("click", elsewhere, true);
    };
  }, [armed]);
  return {
    armed,
    /** True when the tap should act now. */
    tap(id: string): boolean {
      if (midSong && armed !== id) {
        setArmed(id);
        armedAt.current = steadyNow();
        return false;
      }
      // The second half of a double tap: nobody has read the question yet.
      if (midSong && steadyNow() - armedAt.current < DOUBLE_TAP_MS) return false;
      setArmed(null);
      return true;
    },
  };
}

function SheetFrame({ title, onClose, children, footer, leading }: {
  title: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  leading?: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-background" role="dialog" aria-modal="true">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        {leading}
        <div className="min-w-0 flex-1">{title}</div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-md p-2 text-muted-foreground hover:text-foreground"
        >
          <X className="size-5" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {footer}
    </div>
  );
}

// --- the set -------------------------------------------------------------------

export function SetSheet({
  songs,
  setName,
  currentIdx,
  midSong,
  canAddSongs,
  onGo,
  onOpenLibrary,
  onClose,
}: {
  songs: BandSong[];
  setName: string;
  currentIdx: number;
  midSong: boolean;
  canAddSongs: boolean;
  onGo: (itemId: string) => void;
  onOpenLibrary: () => void;
  onClose: () => void;
}) {
  const confirm = useConfirmTap(midSong);
  return (
    <SheetFrame
      title={
        <div>
          <div className="font-semibold">All songs</div>
          <div className="truncate text-xs text-muted-foreground">{setName}</div>
        </div>
      }
      onClose={onClose}
      footer={
        canAddSongs && (
          <div className="border-t border-border p-3">
            <button
              type="button"
              // Must switch screens and focus inside this tap (see
              // `openAndFocus`) or phones won't raise the keyboard.
              onClick={onOpenLibrary}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-foreground/[0.05] py-3 hover:bg-foreground/[0.1] transition-colors font-medium"
              data-testid="open-library"
            >
              <Library className="size-5" />
              Full library
            </button>
          </div>
        )
      }
    >
      <ol className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="set-grid">
        {songs.map((s, i) => {
          const current = i === currentIdx;
          const armed = confirm.armed === s.itemId;
          const key = displayKey(s.chart, s.transpose);
          return (
            <li key={s.itemId}>
              <button
                type="button"
                aria-current={current ? "true" : undefined}
                data-armed={armed || undefined}
                onClick={() => {
                  if (current && !midSong) return onClose();
                  if (!confirm.tap(s.itemId)) return;
                  onGo(s.itemId);
                  onClose();
                }}
                className={[
                  "flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-left",
                  armed
                    ? "border-amber-400 bg-amber-400/20"
                    : current
                      ? "border-emerald-500 bg-emerald-500/15"
                      : "border-border bg-muted/30",
                ].join(" ")}
              >
                <span className="w-6 shrink-0 text-right text-sm text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{s.title}</span>
                  {armed ? (
                    <span className="block text-xs font-semibold text-amber-300">Tap again to go</span>
                  ) : s.author && <span className="block truncate text-xs text-muted-foreground">{s.author}</span>}
                </span>
                {key && <KeyBadge songKey={key} />}
              </button>
            </li>
          );
        })}
      </ol>
    </SheetFrame>
  );
}

// --- the library ---------------------------------------------------------------

export function LibrarySheet({
  library,
  current,
  inSet,
  midSong,
  adding = null,
  reachable = true,
  onAdd,
  onGoExisting,
  onBack,
  onClose,
  inputRef,
}: {
  library: LibrarySong[] | null;
  /** The song being played now — "Fits next" suggests what follows it. */
  current?: BandSong;
  /** Song id → the set item already playing it. */
  inSet: Map<string, string>;
  midSong: boolean;
  /** The song being added, or that couldn't be. */
  adding?: Adding | null;
  /** The slides computer answers. */
  reachable?: boolean;
  /** `key`: play it in this key ("fits next" moved it). */
  onAdd: (songId: string, when: "next" | "now", key?: string) => void;
  onGoExisting: (itemId: string) => void;
  onBack: () => void;
  onClose: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const index = useMemo(() => (library ? buildLibraryIndex(library) : null), [library]);
  const hits = useMemo(() => (index && query.trim() ? searchLibrary(index, query) : null), [index, query]);
  const recent = useMemo(() => (index ? recentSongs(index) : []), [index]);
  const fits = useMemo(() => (library ? fitsNext(current, library, inSet) : []), [library, current, inSet]);
  const confirm = useConfirmTap(midSong);

  // Fallback focus for browsers that don't need the gesture (and for tests).
  useEffect(() => {
    inputRef.current?.focus();
  }, [inputRef]);

  const list: { song: LibrarySong; hint: string | null }[] = hits
    ? hits.map((h) => ({ song: h.song, hint: h.via === "lyrics" ? matchingLine(h.song, query) : null }))
    : recent.filter((song) => !fits.some((f) => f.song.id === song.id)).map((song) => ({ song, hint: null }));

  return (
    <SheetFrame
      leading={
        <button type="button" onClick={onBack} aria-label="Back to the set" className="rounded-md p-2 text-muted-foreground">
          <ArrowLeft className="size-5" />
        </button>
      }
      title={
        <input
          ref={inputRef}
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Search titles and lyrics"
          aria-label="Search the library"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(null);
          }}
          className="w-full rounded-md bg-foreground/[0.05] px-3 py-2 text-base"
        />
      }
      onClose={onClose}
    >
      {!index ? (
        <Skeleton label="Loading the library…" className="p-4" />
      ) : (
        <>
          {!hits && fits.length > 0 && (
            <>
              <SectionLabel>Fits next</SectionLabel>
              <ul className="divide-y divide-border" data-testid="fits-next">
                {fits.map((f) => (
                  <SongRow
                    key={f.song.id}
                    song={f.song}
                    subtitle={f.reason}
                    songKey={f.key}
                    moveKey={f.semitones !== 0 ? f.key ?? undefined : undefined}
                    existing={undefined}
                    expanded={open === `fit:${f.song.id}`}
                    onToggle={() => setOpen(open === `fit:${f.song.id}` ? null : `fit:${f.song.id}`)}
                    confirm={confirm}
                    adding={adding?.songId === f.song.id ? adding : null}
                    reachable={reachable}
                    onAdd={onAdd}
                    onGoExisting={onGoExisting}
                  />
                ))}
              </ul>
            </>
          )}
          <SectionLabel>
            {hits ? `${hits.length === 60 ? "60+" : hits.length} match${hits.length === 1 ? "" : "es"}` : "Recently played"}
          </SectionLabel>
          {list.length === 0 && (
            <div className="px-4 py-6 text-sm text-muted-foreground">{hits ? "No songs match." : "No songs played yet — start typing."}</div>
          )}
          <ul className="divide-y divide-border" data-testid="library-results">
            {list.map(({ song, hint }) => (
              <SongRow
                key={song.id}
                song={song}
                subtitle={hint ? `“${hint}”` : song.author ?? ""}
                songKey={song.key}
                existing={inSet.get(song.id)}
                expanded={open === song.id}
                onToggle={() => setOpen(open === song.id ? null : song.id)}
                confirm={confirm}
                adding={adding?.songId === song.id ? adding : null}
                reachable={reachable}
                onAdd={onAdd}
                onGoExisting={onGoExisting}
              />
            ))}
          </ul>
        </>
      )}
    </SheetFrame>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-4 pb-1 pt-3 text-xs font-semibold text-muted-foreground">{children}</div>
  );
}

function SongRow({
  song,
  subtitle,
  songKey,
  moveKey,
  existing,
  expanded,
  onToggle,
  confirm,
  adding,
  reachable,
  onAdd,
  onGoExisting,
}: {
  song: LibrarySong;
  subtitle: string;
  songKey: string | null;
  /** Add it in this key rather than its own. */
  moveKey?: string;
  existing: string | undefined;
  expanded: boolean;
  onToggle: () => void;
  confirm: ReturnType<typeof useConfirmTap>;
  adding: Adding | null;
  reachable: boolean;
  onAdd: (songId: string, when: "next" | "now", key?: string) => void;
  onGoExisting: (itemId: string) => void;
}) {
  const busy = adding !== null && !adding.failed;
  return (
    <li>
      <button
        type="button"
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
        onClick={onToggle}
        aria-expanded={expanded}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{song.title}</span>
          <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
        </span>
        {existing && <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 text-xs text-emerald-400">in set</span>}
        {songKey && <KeyBadge songKey={songKey} />}
      </button>
      {expanded && (
        <div className="flex flex-wrap gap-2 px-4 pb-3">
          {existing ? (
            <ActionButton
              label={confirm.armed === song.id ? "Tap again to go" : "Go to it now"}
              armed={confirm.armed === song.id}
              onClick={() => confirm.tap(song.id) && onGoExisting(existing)}
            />
          ) : (
            <>
              <ActionButton label={busy && adding.when === "next" ? "Adding…" : "Play next"} busy={busy} onClick={() => onAdd(song.id, "next", moveKey)} />
              <ActionButton
                label={busy && adding.when === "now" ? "Adding…" : confirm.armed === song.id ? "Tap again to go" : "Go now"}
                busy={busy}
                armed={confirm.armed === song.id}
                primary
                onClick={() => confirm.tap(song.id) && onAdd(song.id, "now", moveKey)}
              />
            </>
          )}
          {/* Below, so the buttons stay under the finger. */}
          {adding?.failed && (
            <p role="status" className="w-full text-sm font-medium text-amber-300">
              Didn&apos;t go through. {reachable ? "Tap again." : "Reconnecting…"}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function ActionButton({ label, onClick, primary, armed, busy }: { label: string; onClick: () => void; primary?: boolean; armed?: boolean; busy?: boolean }) {
  return (
    <button
      type="button"
      data-armed={armed || undefined}
      disabled={busy}
      onClick={onClick}
      className={`flex-1 rounded-lg border py-2.5 text-sm font-medium disabled:opacity-60 ${
        armed ? "border-amber-400 bg-amber-400/20 text-amber-300" : primary ? "border-transparent bg-primary text-primary-foreground" : "border-border bg-muted/40"
      }`}
    >
      {label}
    </button>
  );
}

/**
 * Open the library screen from a tap and focus its search box in the same
 * tap. `flushSync` renders the input before the handler returns, so the
 * `focus()` still counts as user-initiated and phones raise the keyboard.
 */
export function openAndFocus(open: () => void, inputRef: React.RefObject<HTMLInputElement | null>) {
  flushSync(open);
  inputRef.current?.focus();
}

