/**
 * The song library: every song, searched by title, words, topic and filters
 * (the one search, as in a service), sorted, and the readings saved from
 * services. One view for the desktop and the web app; the slides computer
 * adds its ways to bring songs in (`useLibraryTools` in the platform).
 */

import { shortcutLabel } from "@/lib/pageShortcuts";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarPlus, FolderOpen, Plus, Search, Trash2, Type, X } from "lucide-react";

import type { ChartMetaRow, ReadingRow, SongRow, SongSort } from "@/core/library";
import { KeyBadge } from "@/components/KeyBadge";
import { useFileImportTools } from "@/components/library/fileImportTools";
import { SearchUnderstood } from "@/components/library/SearchUnderstood";
import { usePlatform, type LibraryTools } from "@/components/platform";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem, MenuSeparator, useContextMenu } from "@/components/ui/Menu";
import { useSongActions } from "@/components/library/songActions";
import type { SetlistRow } from "@/core/library";
import { useConfirm } from "@/lib/confirm";
import { parseSong } from "@/lib/parseSong";
import { withoutPart } from "@/lib/smartSearch/parseQuery";
import { useSmartSearch } from "@/lib/smartSearch/useSmartSearch";
import { resultKeys } from "@/lib/resultKeys";
import { useToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useLibrary, useLibraryVersion, usePermissions } from "@/library/context";
import { useNarrow } from "@/lib/useNarrow";
import { scrollBehavior } from "@/lib/scrollBehavior";
import { copyHints } from "@/core/songCopies";
import { SongTitle } from "@/components/SongTitle";
import { Skeleton } from "@/components/ui/skeleton";

interface Props {
  /** Title the page "Songs" (as Services is titled). */
  title?: boolean;
  /** Open a song, or `null` for a new one. */
  onOpenSong: (id: string | null) => void;
  /** Bumped when the library changed elsewhere. */
  reloadKey?: number;
  /** Songs were brought in (the platform's import). */
  onAfterImport?: () => void;
  /** Whether this person may add songs. Without it: their role. */
  canAddSongs?: boolean;
  /** Said when the library has no songs (how songs get here). */
  emptyHint?: string;
  className?: string;
}

const SORT_OPTIONS: { value: SongSort; label: string }[] = [
  { value: "alphabetical", label: "A–Z" },
  { value: "recently_added", label: "Recently added" },
  { value: "recently_edited", label: "Recently edited" },
  { value: "popular", label: "Popular" },
];

const NO_TOOLS: LibraryTools = {};
const NO_LEAD_SHEETS = (): ReadonlySet<string> => EMPTY;
const EMPTY: ReadonlySet<string> = new Set();

/** The search, kept while a song is open, so Back finds the list as it was. */
let lastQuery = "";

export function LibraryView({
  title = false,
  onOpenSong,
  reloadKey = 0,
  onAfterImport,
  canAddSongs: canAddSongsProp,
  emptyHint,
  className = "h-full",
}: Props) {
  const library = useLibrary();
  const platform = usePlatform();
  const permissions = usePermissions();
  const phone = useNarrow();
  const canAddSongs = canAddSongsProp ?? permissions.editSongs;
  const toast = useToast();
  const confirm = useConfirm();
  const [query, setQueryState] = useState(lastQuery);
  const setQuery = (q: string) => {
    lastQuery = q;
    setQueryState(q);
  };
  // Changes made elsewhere (another device, an assistant) show here.
  // Songs brought in here: read again at once.
  const [imported, setImported] = useState(0);
  // The songs the last import brought in: highlighted, and the first of them
  // in the list's order scrolled into view, since people check them next.
  const [justImported, setJustImported] = useState<ReadonlySet<string> | null>(null);
  const scrolledTo = useRef(false);
  const loadKey = useLibraryVersion(reloadKey + imported);

  // Song files can be brought in anywhere; the slides computer adds more ways.
  const allTools = (platform.useLibraryTools ?? useFileImportTools)({
    onImported: (songIds) => {
      setImported((n) => n + 1);
      if (songIds?.length) {
        setJustImported(new Set(songIds));
        scrolledTo.current = false;
      }
      onAfterImport?.();
    },
  });
  const tools = canAddSongs ? allTools : NO_TOOLS;
  // Songs with a lead sheet: the score follower can follow them by the music.
  const leadSheets = (platform.useLeadSheetSongs ?? NO_LEAD_SHEETS)(loadKey);

  // Readings (a creed, a prayer) saved from a service. The switch between
  // them and the songs only appears once there is one.
  const [readings, setReadings] = useState<ReadingRow[]>([]);
  const [showing, setShowing] = useState<"songs" | "readings">("songs");
  useEffect(() => {
    library.listReadings().then(setReadings, () => undefined);
  }, [library, loadKey]);
  const showReadings = showing === "readings" && readings.length > 0;
  const q = query.trim().toLowerCase();
  const visibleReadings = readings.filter(
    (r) => q === "" || r.title.toLowerCase().includes(q) || r.body_text.toLowerCase().includes(q),
  );

  async function handleDeleteReading(r: ReadingRow) {
    const ok = await confirm({
      title: `Delete "${r.title}"?`,
      message: "It goes from the library. Services that already use it keep their copy.",
      confirmLabel: "Delete",
      variant: "destructive",
    });
    if (!ok) return;
    try {
      await library.deleteReading(r.id);
      setReadings((all) => all.filter((x) => x.id !== r.id));
    } catch (err) {
      toast.error(`Delete failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  const [sort, setSort] = useState<SongSort>("alphabetical");
  const [songs, setSongs] = useState<SongRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Song id → the chart's key and whether it has chords, for songs with one.
  const [charts, setCharts] = useState<Record<string, ChartMetaRow>>({});
  // Song id → the key it's usually played in (its services', else its chart's).
  const [usualKeys, setUsualKeys] = useState<Record<string, string>>({});
  // Two songs of one title show what tells them apart.
  const hints = useMemo(() => copyHints(songs ?? []), [songs]);
  useEffect(() => {
    library.listChartMeta().then(setCharts, () => setCharts({}));
    library.listUsualKeys().then(setUsualKeys, () => setUsualKeys({}));
  }, [library, loadKey]);

  // An empty box lists the library in the chosen order; anything typed goes
  // through the one search (titles, lyrics, topics, filters).
  const searching = query.trim() !== "";
  useEffect(() => {
    if (searching) return;
    let cancelled = false;
    setError(null);
    library
      .listSongs(sort)
      .then((rows) => {
        if (!cancelled) setSongs(rows);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setSongs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [library, searching, sort, loadKey]);
  const { result: found, error: searchError, stale } = useSmartSearch(query, loadKey);
  const actions = useSongActions(loadKey);
  const canPlan = permissions.editServices;
  // Songs picked with Cmd/Ctrl- or Shift-click, to delete or add together.
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  // While a search runs, what was showing stays (dimmed), never "Loading…".
  const shown = searching ? (found?.songs ?? songs) : songs;
  const waiting = searching && (stale || !found);

  const pickedSongs = (shown ?? []).filter((s) => picked.has(s.id));
  const canPick = canAddSongs || canPlan;
  useEffect(() => {
    if (picked.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPicked(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked]);
  // Picks go with the list they were made in.
  useEffect(() => setPicked(new Set()), [query, sort, showing]);
  useEffect(() => {
    if (picked.size === 0) anchor.current = null;
  }, [picked]);

  function clickRow(song: SongRow, e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) {
    const list = shown ?? [];
    if (canPick && (e.metaKey || e.ctrlKey)) {
      const next = new Set(picked);
      if (next.has(song.id)) next.delete(song.id);
      else next.add(song.id);
      anchor.current = song.id;
      setPicked(next);
      return;
    }
    if (canPick && e.shiftKey) {
      const to = list.findIndex((s) => s.id === song.id);
      // No anchor (or it was deleted): the range is just this song.
      const found = list.findIndex((s) => s.id === anchor.current);
      const from = found < 0 ? to : found;
      const [lo, hi] = [Math.min(from, to), Math.max(from, to)];
      setPicked(new Set([...picked, ...list.slice(Math.max(lo, 0), hi + 1).map((s) => s.id)]));
      anchor.current = song.id;
      return;
    }
    onOpenSong(song.id);
  }

  /** Shift+↓/↑: this song and the next are picked, and focus moves on. */
  function shiftArrow(song: SongRow, by: 1 | -1) {
    const list = shown ?? [];
    const at = list.findIndex((s) => s.id === song.id);
    const next = list[at + by];
    if (at < 0 || !next) return;
    setPicked(new Set([...picked, song.id, next.id]));
    anchor.current = next.id;
    document.querySelector<HTMLElement>(`[data-song-id="${next.id}"] button[data-result]`)?.focus();
  }

  async function deletePicked(songs: SongRow[]) {
    const gone = await actions.deleteSongs(songs);
    if (gone.size > 0) {
      setPicked((p) => new Set([...p].filter((id) => !gone.has(id))));
      setSongs((all) => all?.filter((s) => !gone.has(s.id)) ?? all);
      setImported((n) => n + 1);
    }
  }

  useEffect(() => {
    if (!justImported || scrolledTo.current || !shown) return;
    const first = shown.find((s) => justImported.has(s.id));
    if (!first) return;
    scrolledTo.current = true;
    requestAnimationFrame(() =>
      document.querySelector(`[data-song-id="${first.id}"]`)?.scrollIntoView?.({ block: "center", behavior: scrollBehavior() }),
    );
  }, [shown, justImported]);

  return (
    <div className={cn("relative flex flex-col", className)} {...tools.dropProps} onKeyDown={resultKeys}>
      {tools.extra}
      <header className="flex flex-wrap items-center gap-2 bg-background px-3 py-4 sm:gap-3 sm:px-6">
        {title && <h1 className="mr-2 text-2xl font-semibold max-sm:w-full">Songs</h1>}
        <div className="relative min-w-[180px] max-w-md flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery("")}
            placeholder={showReadings ? "Search text slides…" : "Search songs, lyrics or topics…"}
            aria-label={showReadings ? "Search text slides" : "Search songs"}
            data-testid="song-search"
            data-page-search
            className="h-9 pl-9 [@media(pointer:coarse)]:h-11"
          />
        </div>
        {readings.length > 0 && (
          <div className="flex rounded-lg bg-foreground/[0.06] p-0.5 text-xs" role="tablist">
            {(["songs", "readings"] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={showing === id}
                onClick={() => setShowing(id)}
                className={cn(
                  "rounded px-2.5 py-1 font-medium [@media(pointer:coarse)]:py-2.5",
                  showing === id ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {id === "songs" ? "Songs" : "Text slides"}
              </button>
            ))}
          </div>
        )}
        {!showReadings && !phone && (
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SongSort)}
            disabled={query.trim() !== ""}
            aria-label="Sort songs"
            className="h-9 rounded-md border border-transparent bg-foreground/[0.06] px-3 text-sm disabled:opacity-50 [@media(pointer:coarse)]:h-11"
            title={query.trim() !== "" ? "Clear search to change sort" : undefined}
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {tools.actions}
        {canAddSongs && (
          <Button
            onClick={() => onOpenSong(null)}
            size="sm"
            data-testid="new-song"
            data-page-new
            title={shortcutLabel("N") && `New song (${shortcutLabel("N")})`}
          >
            <Plus className="size-4" />
            New song
          </Button>
        )}
        {(tools.menuItems || (phone && !showReadings)) && (
          <Menu label="More options">
            {/* On a phone the order goes in here, so the search has the row. */}
            {phone &&
              !showReadings &&
              SORT_OPTIONS.map((o) => (
                <MenuItem key={o.value} checked={sort === o.value} disabled={query.trim() !== ""} onSelect={() => setSort(o.value)}>
                  {o.label}
                </MenuItem>
              ))}
            {phone && !showReadings && tools.menuItems && <MenuSeparator />}
            {tools.menuItems}
          </Menu>
        )}
      </header>

      {(searching ? searchError : error) && (
        <div className="border-b border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive sm:px-6">
          {searching ? searchError : error}
        </div>
      )}
      {searching && found && <SearchUnderstood result={found} onRemove={(part) => setQuery(withoutPart(query, part))} />}

      <div className="flex-1 overflow-y-auto">
        {showReadings && (
          <>
            <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground sm:px-6">
              Saved from a service with &quot;Save to library&quot;. Add one to a service from its search.
            </p>
            <ul className="divide-y divide-border" data-testid="library-readings">
              {visibleReadings.map((r) => (
                <li key={r.id} className="group flex items-center gap-4 px-3 py-3 sm:px-6">
                  <Type className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{r.title}</div>
                    <div className="truncate text-xs text-muted-foreground">{firstLine(r.body_text)}</div>
                  </div>
                  {canAddSongs && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteReading(r)}
                      title="Delete from the library"
                      aria-label={`Delete ${r.title}`}
                      className="rounded p-1 text-muted-foreground hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0 [@media(pointer:coarse)]:p-2.5"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {!showReadings && shown === null && <Skeleton label="Loading library…" className="px-3 sm:px-6" />}
        {!showReadings && shown?.length === 0 && !waiting && (
          <EmptyState
            onNewSong={canAddSongs ? () => onOpenSong(null) : undefined}
            actions={canAddSongs ? tools.emptyActions : undefined}
            hint={emptyHint}
            query={searching ? query : null}
          />
        )}
        {!showReadings && shown && shown.length > 0 && (
          <ul
            className={cn("divide-y divide-border", waiting && "pointer-events-none opacity-50")}
            aria-busy={waiting || undefined}
            data-testid="song-list"
          >
            {shown.map((song) => (
              <SongRowItem
                key={song.id}
                song={song}
                usualKey={usualKeys[song.id] ?? charts[song.id]?.key ?? null}
                hint={hints.get(song.id)}
                hasChords={charts[song.id]?.has_chords ?? false}
                hasLeadSheet={leadSheets.has(song.id)}
                justImported={justImported?.has(song.id) ?? false}
                matched={searching ? found?.reasons[song.id] : undefined}
                picked={picked.has(song.id)}
                onClick={(e) => clickRow(song, e)}
                onShiftArrow={canPick ? (by) => shiftArrow(song, by) : undefined}
                menu={() => (
                  <>
                    {/* Open is for one song; a group's menu has only what acts on them all. */}
                    {!(picked.has(song.id) && pickedSongs.length > 1) && (
                      <MenuItem icon={<FolderOpen />} onSelect={() => onOpenSong(song.id)}>
                        Open
                      </MenuItem>
                    )}
                    {canPlan && actions.coming.length > 0 && (
                      <>
                        <MenuSeparator />
                        <ComingServices
                          count={picked.has(song.id) ? pickedSongs.length : 1}
                          services={actions.coming}
                          onPick={(sl) => {
                            // A group's add clears the pick, as from the bar.
                            const group = picked.has(song.id);
                            void actions.addToService(sl, group ? pickedSongs : [song]).then(() => group && setPicked(new Set()));
                          }}
                        />
                      </>
                    )}
                    {canAddSongs && (
                      <>
                        <MenuSeparator />
                        <MenuItem icon={<Trash2 />} destructive onSelect={() => void deletePicked(picked.has(song.id) ? pickedSongs : [song])}>
                          {picked.has(song.id) && pickedSongs.length > 1 ? `Delete ${pickedSongs.length} songs` : "Delete"}
                        </MenuItem>
                      </>
                    )}
                  </>
                )}
              />
            ))}
          </ul>
        )}
        {!showReadings && pickedSongs.length > 0 && (
          // Floats over the bottom of the list, so the rows don't move under
          // the pointer between a Cmd-click and a Shift-click.
          <div className="pointer-events-none sticky bottom-4 z-10 flex justify-center px-3">
          <div
            role="toolbar"
            aria-label="Picked songs"
            data-testid="picked-songs"
            className="pointer-events-auto flex items-center gap-2 rounded-full border border-border bg-popover py-1.5 pl-4 pr-1.5 text-sm shadow-lg"
          >
            <span className="font-medium">{pickedSongs.length === 1 ? "1 song" : `${pickedSongs.length} songs`}</span>
            {canPlan && actions.coming.length > 0 && (
              <Menu
                align="right"
                placement="above"
                trigger={(toggle) => (
                  <Button size="sm" variant="outline" onClick={(e) => toggle(e)} aria-haspopup="menu">
                    <CalendarPlus className="size-4" />
                    Add to service
                  </Button>
                )}
              >
                <ComingServices count={pickedSongs.length} services={actions.coming} onPick={(sl) => void actions.addToService(sl, pickedSongs).then(() => setPicked(new Set()))} />
              </Menu>
            )}
            {canAddSongs && (
              <Button size="sm" variant="outline" className="text-destructive" onClick={() => void deletePicked(pickedSongs)}>
                <Trash2 className="size-4" />
                Delete
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())} aria-label="Clear picked songs" title="Clear (Esc)">
              <X className="size-4" />
            </Button>
          </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SongRowItem({
  song,
  hint,
  usualKey,
  hasChords,
  hasLeadSheet = false,
  justImported = false,
  matched,
  picked = false,
  onClick,
  onShiftArrow,
  menu,
}: {
  song: SongRow;
  /** The key it's usually played in: what its badge shows. */
  usualKey: string | null;
  hasChords: boolean;
  hasLeadSheet?: boolean;
  /** Brought in by the last import: shown so, to check it over. */
  justImported?: boolean;
  /** The passage a topic search matched, shown instead of the first line. */
  matched?: string;
  /** What tells it from another song of the same title. */
  hint?: string;
  /** Picked with Cmd/Ctrl- or Shift-click. */
  picked?: boolean;
  /** A plain click opens it; with Cmd/Ctrl or Shift it's picked. */
  onClick: (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => void;
  /** Shift+↓/↑ on it: pick from the keyboard. */
  onShiftArrow?: (by: 1 | -1) => void;
  /** Its right-click menu. */
  menu: () => React.ReactNode;
}) {
  const ctx = useContextMenu(menu);
  const preview = useMemo(() => matched ?? firstLine(song.body_text), [matched, song.body_text]);
  const slideCount = useMemo(() => parseSong(song.body_text).slides.length, [song.body_text]);

  return (
    <li data-song-id={song.id} data-just-imported={justImported || undefined} data-picked={picked || undefined} className={cn(ctx.open && "bg-accent/60")} onContextMenu={ctx.onContextMenu}>
      {ctx.menu}
      <button
        type="button"
        onClick={(e) => onClick({ metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey })}
        onKeyDown={(e) => {
          if (!onShiftArrow || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          e.stopPropagation();
          onShiftArrow(e.key === "ArrowDown" ? 1 : -1);
        }}
        // Opening is what a click does; being picked is a state it's in.
        aria-description={picked ? "Picked" : undefined}
        data-result
        className={cn(
          "flex min-h-14 w-full items-center gap-3 px-3 py-3 text-left transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none sm:gap-4 sm:px-6",
          justImported && "border-l-4 border-primary bg-primary/10 pl-2 sm:pl-5",
          picked && "border-l-4 border-primary bg-primary/25 pl-2 hover:bg-primary/30 sm:pl-5",
        )}
      >
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">
            <SongTitle title={song.title} hint={hint} />
          </div>
          {preview && (
            <div
              className={`truncate text-xs text-muted-foreground${matched ? " italic" : ""}`}
              title={matched ? "Why this song came up" : undefined}
            >
              {preview}
            </div>
          )}
        </div>
        {justImported && (
          <span className="rounded bg-primary px-1.5 py-0.5 text-xs font-medium text-primary-foreground">Just imported</span>
        )}
        {hasLeadSheet && (
          <span
            className="text-xs text-muted-foreground max-sm:hidden"
            title="Has a lead sheet: the AI can follow this song by its melody and chords"
          >
            lead sheet
          </span>
        )}
        {/* A key means it has chords; the word is for chords with no key. */}
        {hasChords && !usualKey && (
          <span className="text-xs text-muted-foreground max-sm:hidden" title="Has a chord chart for band screens">
            chords
          </span>
        )}
        {/* Fixed widths, so keys and counts each run down a column. */}
        <span className={cn("flex w-8 shrink-0 justify-center", !usualKey && "max-sm:hidden")}>
          {usualKey && <KeyBadge songKey={usualKey} className="size-6 text-xs" />}
        </span>
        <div className="hidden w-16 shrink-0 text-right text-xs tabular-nums text-muted-foreground sm:block">
          {slideCount} {slideCount === 1 ? "slide" : "slides"}
        </div>
      </button>
    </li>
  );
}

/** "Add to …" for each coming service, in a menu. */
function ComingServices({
  services,
  onPick,
  count = 1,
}: {
  services: SetlistRow[];
  onPick: (service: SetlistRow) => void;
  count?: number;
}) {
  return (
    <>
      {services.map((sl) => (
        <MenuItem key={sl.id} icon={<CalendarPlus />} onSelect={() => onPick(sl)}>
          {count > 1 ? `Add ${count} songs to` : "Add to"} {sl.name || "Untitled service"}
        </MenuItem>
      ))}
    </>
  );
}

function firstLine(body: string): string {
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) continue;
    return trimmed;
  }
  return "";
}

function EmptyState({
  onNewSong,
  actions,
  hint,
  query,
}: {
  onNewSong?: () => void;
  actions?: React.ReactNode;
  hint?: string;
  query: string | null;
}) {
  if (query !== null) {
    return <div className="px-6 py-12 text-center text-sm text-muted-foreground">No song matches &ldquo;{query.trim()}&rdquo;.</div>;
  }
  return (
    <div className="flex flex-col items-center gap-4 px-6 py-16 text-center">
      <div className="max-w-md text-sm text-muted-foreground">{hint ?? "Your library is empty."}</div>
      {(onNewSong || actions) && (
        <div className="flex flex-wrap justify-center gap-3">
          {onNewSong && (
            <Button onClick={onNewSong} size="sm">
              <Plus className="size-4" />
              Create your first song
            </Button>
          )}
          {actions}
        </div>
      )}
    </div>
  );
}
