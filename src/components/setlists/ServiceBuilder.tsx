/**
 * The service builder: put songs, Bible passages and text slides in order,
 * set each song's key for the day, and shape the slides for this service.
 *
 * One builder for the desktop and the web app. It gets its data from
 * `useLibrary()` and runs in a browser; what needs the slides computer
 * (presenting, band screens, Bibles on this device, song files) the desktop
 * hands it through `components/platform.tsx`.
 *
 * Wide, it's three panels: the running order, every slide, and the search.
 * On a phone it's one column at a time: the order or the slides, with the
 * search opening over them.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Pencil,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  CalendarPlus,
  Check,
  Copy,
  FolderOpen,
  GripVertical,
  PanelRightClose,
  Plus,
  Search,
  Trash2,
  Type,
  X,
} from "lucide-react";

import { checkReference } from "@/core/bibleBooks";
import { resultKeys } from "@/lib/resultKeys";
import type { ReadingRow, SetlistDetail, SetlistItemWithSong, SongRow } from "@/core/library";
import { KeyBadge } from "@/components/KeyBadge";
import { ServiceKeyBadge } from "@/components/ServiceKeyBadge";
import { SearchUnderstood } from "@/components/library/SearchUnderstood";
import { SetlistSongSlides } from "@/components/setlists/SetlistSongSlides";
import { fitsAfter, fitSongs, type FitSong, type FitSuggestion } from "@/lib/band/fitsNext";
import { usePlatform, type ServiceTools } from "@/components/platform";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem, MenuSeparator, useContextMenu } from "@/components/ui/Menu";
import { ResizablePanels } from "@/components/ui/ResizablePanels";
import { useConfirm } from "@/lib/confirm";
import {
  itemCountLabel,
  itemKind,
  itemLabel,
  needsVerses,
  readingSlides,
  scriptureFromPassage,
  textSlides,
} from "@/lib/serviceItems";
import { nameForDate, shortServiceDate } from "@/lib/setlistName";
import { parseSlidesOverride } from "@/lib/slideSequence";
import { isTypingTarget, slideAfterArrow } from "@/lib/slideKeys";
import { withoutPart } from "@/lib/smartSearch/parseQuery";
import { useSmartSearch } from "@/lib/smartSearch/useSmartSearch";
import { useToast } from "@/lib/toast";
import { runUndo, useUndo } from "@/lib/undo";
import { copyHints } from "@/core/songCopies";
import { SongTitle } from "@/components/SongTitle";
import { useServiceDateField } from "@/lib/useServiceDateField";
import { cn } from "@/lib/utils";
import { useLibrary, useLibraryVersion, usePermissions } from "@/library/context";
import { useServiceActions } from "@/components/home/useServiceActions";
import { useSongFileImport } from "@/components/library/useSongFileImport";
import type { ScripturePassage } from "@/types/generated";
import { scrollBehavior } from "@/lib/scrollBehavior";
import { Skeleton } from "@/components/ui/skeleton";

/** How many of the most-used songs the search panel offers before any typing. */
const SUGGESTED_SONGS = 30;

const RESULTS_HEADING = "px-3 pb-1 text-xs font-semibold text-muted-foreground";

const NAME_AUTOSAVE_MS = 800;
/** Below this width the songs & scripture panel starts folded away,
 * leaving the slides room for two columns. */
const NARROW_WINDOW_PX = 1100;
/** Below this, the running order folds away while the search is open. */
const CROWDED_WINDOW_PX = 940;
/** Below this width (a phone) the builder shows one column at a time. */
const PHONE_WINDOW_PX = 640;

export interface ServiceBuilderProps {
  setlistId: string;
  onClose: () => void;
  /** What the back button says it goes back to. */
  backLabel?: string;
  /** Bumped when the library changed elsewhere (e.g. an AI assistant). */
  reloadKey?: number;
  /** Opened straight from "New service". Only then is an untouched, empty
   * service discarded on the way back — never one that existed before. */
  justCreated?: boolean;
  /** Open a song (its editor, or its chords for someone who can't edit). */
  onEditSong?: (songId: string, item: SetlistItemWithSong) => void;
  /** What the button that does that says. */
  openSongLabel?: string;
  /** Open another service: the copy made for next week. */
  onOpenService?: (setlistId: string, how: { copied: boolean }) => void;
  /** Only to look at. Without it: whether this person's role can change services. */
  readOnly?: boolean;
  /** Whether this person may change library songs ("Save to library"). Without it: their role. */
  canEditSongs?: boolean;
  /** The builder's box: the desktop fills the window. */
  className?: string;
}

/** The builder's own width (beside the web app's sidebar it's less than the
 * window's); the window's where it can't be measured. */
function useOwnWidth(): [number, (el: HTMLDivElement | null) => void] {
  const [width, setWidth] = useState(() => window.innerWidth);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") {
      const onResize = () => setWidth(window.innerWidth);
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }
    const observer = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width;
      if (w) setWidth(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [width, setEl];
}

const NO_TOOLS = (): ServiceTools => ({});

export function ServiceBuilder({
  setlistId,
  onClose,
  reloadKey = 0,
  backLabel = "Services",
  justCreated = false,
  onEditSong,
  openSongLabel = "Edit song",
  onOpenService,
  readOnly: readOnlyProp,
  canEditSongs: canEditSongsProp,
  className = "h-screen w-screen",
}: ServiceBuilderProps) {
  const library = useLibrary();
  const permissions = usePermissions();
  // "Copy for the next service", as everywhere a service is copied.
  const serviceActions = useServiceActions({
    toNew: () => undefined,
    toCopy: (id) => {
      leftByButton.current = true;
      onOpenService?.(id, { copied: true });
    },
  });
  const readOnly = readOnlyProp ?? !permissions.editServices;
  const canEditSongs = canEditSongsProp ?? permissions.editSongs;
  const platform = usePlatform();
  const toast = useToast();
  const confirm = useConfirm();

  const [detail, setDetail] = useState<SetlistDetail | null>(null);
  const [name, setName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  // Adding from the search takes two clicks: the first picks the result
  // ("Click again to add"), the second adds it. A double click, or a stray
  // one, never puts a song in twice.
  const [armedAdd, setArmedAdd] = useState<string | null>(null);
  const lastAdd = useRef({ id: "", at: 0 });
  // A song already in the service opens to "Add again" and "Remove from
  // service" instead, until another is picked. `byKey`: opened with Enter.
  const [openSong, setOpenSong] = useState<{ id: string; byKey: boolean } | null>(null);
  useEffect(() => {
    if (!armedAdd) return;
    const t = setTimeout(() => setArmedAdd(null), ARMED_ADD_MS);
    return () => clearTimeout(t);
  }, [armedAdd]);
  useEffect(() => {
    setArmedAdd(null);
    setOpenSong(null);
  }, [searchQuery]);
  /** A result's click: Enter on it (`detail` 0) adds at once, since a key
   * can't double-click; a mouse or finger takes two. */
  function pickResult(e: { detail: number }, key: string, add: () => void) {
    setOpenSong(null);
    if (e.detail !== 0 && armedAdd !== key) {
      setArmedAdd(key);
      return;
    }
    setArmedAdd(null);
    add();
  }
  /** A song already in the service: its two buttons, and away again. The
   * second click of a double click leaves them open. */
  function toggleSong(e: { detail: number }, id: string) {
    setArmedAdd(null);
    if (e.detail > 1) return;
    setOpenSong((o) => (o?.id === id ? null : { id, byKey: e.detail === 0 }));
  }
  /** One of those buttons. With the keyboard, the cursor goes back to the search. */
  function songAction(e: { detail: number }, act: () => void) {
    setOpenSong(null);
    if (e.detail === 0) songSearchRef.current?.focus();
    act();
  }
  // A new service's first job is finding songs: the cursor starts in the
  // search, once the width is known (not on a phone, where the keyboard
  // would jump up).
  const songSearchRef = useRef<HTMLInputElement>(null);
  const focusedNew = useRef(false);
  useEffect(() => {
    if (!justCreated || focusedNew.current || width === 0 || phone) return;
    const box = songSearchRef.current;
    if (!box) return;
    focusedNew.current = true;
    box.focus();
  });
  // A passage typed into the songs search: offered as a Bible lookup.
  const [bibleQuery, setBibleQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [selectedSlide, setSelectedSlide] = useState<{
    itemId: string;
    slideIdx: number;
  } | null>(null);
  const [rightTab, setRightTab] = useState<"songs" | "scripture">("songs");
  const [width, measure] = useOwnWidth();
  const narrow = width < NARROW_WINDOW_PX;
  const phone = width < PHONE_WINDOW_PX;
  // On a phone: the running order or the slides, one at a time.
  const [phoneView, setPhoneView] = useState<"order" | "slides">("order");
  // Folds with the window; the rail's buttons open it again.
  const [searchOpen, setSearchOpen] = useState(!narrow);
  useEffect(() => setSearchOpen(!narrow), [narrow]);
  // Before anything is typed, the search panel offers the songs used most.
  const [suggested, setSuggested] = useState<SongRow[]>([]);
  // Two songs of one title show what tells them apart.
  const [hints, setHints] = useState<Map<string, string>>(() => new Map());
  // Readings saved to the library, searched alongside the songs.
  const [readings, setReadings] = useState<ReadingRow[]>([]);
  const [chartKeys, setChartKeys] = useState<Record<string, string | null>>({});
  // What "Fits next" picks from.
  const [fitChoices, setFitChoices] = useState<ReturnType<typeof fitSongs>>([]);
  const searchShown = !readOnly && (searchOpen || (!phone && detail?.items.length === 0));
  // After the service's last song, in the key it's played in that day. It
  // looks through the whole library: not on every key typed or slide picked.
  const items = detail?.items;
  const offerFits = searchShown && searchQuery.trim() === "";
  const fits = useMemo(() => {
    const last = offerFits ? items?.filter((i) => i.song_id).slice(-1)[0] : undefined;
    const meta = last && fitChoices.find((s) => s.id === last.song_id);
    if (!meta) return [];
    return fitsAfter({ ...meta, key: last.song_key ?? meta.key }, fitChoices, new Set(items!.map((i) => i.song_id ?? "")));
  }, [offerFits, items, fitChoices]);
  // "Fits next" arrives above the list with the first song added. The list
  // stays where it was under the pointer; "Fits next" is a scroll up.
  const resultsRef = useRef<HTMLDivElement>(null);
  const fitsRef = useRef<HTMLDivElement>(null);
  const fitsShown = fits.length > 0;
  useLayoutEffect(() => {
    // Only straight after adding: opened with songs in it, it starts at the top.
    if (fitsShown && lastAdd.current.at > 0 && resultsRef.current && fitsRef.current) {
      resultsRef.current.scrollTop += fitsRef.current.offsetHeight;
    }
  }, [fitsShown]);
  const gridRef = useRef<HTMLDivElement>(null);
  // The song picked stays the one marked until the person scrolls away from it
  // themself: a song near the end can't come right to the top of the page.
  const followScroll = useRef(true);

  // Changes made elsewhere (another device's sync, an assistant) show here.
  const loadKey = useLibraryVersion(reloadKey);
  /** Each song's slide edit still waiting to save: taking it cancels the save. */
  const pendingSlideEdits = useRef(new Map<string, () => string | undefined>());
  // While a song is dragged with the keyboard, the arrows move it, not the slides.
  const [keyboardDrag, setKeyboardDrag] = useState(false);

  const selectSlide = useCallback((itemId: string, slideIdx: number) => {
    setSelectedSlide({ itemId, slideIdx });
    setActiveItemId(itemId);
    followScroll.current = false;
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-rail-item-id="${itemId}"]`)
        ?.scrollIntoView?.({ behavior: scrollBehavior(), block: "nearest" });
      const card = gridRef.current?.querySelector<HTMLElement>(`[data-slide-pos="${itemId}:${slideIdx}"]`);
      card?.scrollIntoView?.({ behavior: scrollBehavior(), block: "nearest" });
      // A keyboard user's focus follows the highlight, so the menu key,
      // Delete and a screen reader all mean the slide that's shown.
      if (document.activeElement?.closest("[data-slide-pos]")) {
        card?.querySelector<HTMLElement>("button[aria-pressed]")?.focus({ preventScroll: true });
      }
    });
  }, []);

  const scrollToSong = useCallback((itemId: string) => {
    setActiveItemId(itemId);
    setSelectedSlide({ itemId, slideIdx: 0 });
    followScroll.current = false;
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-rail-item-id="${itemId}"]`)
        ?.scrollIntoView?.({ behavior: scrollBehavior(), block: "nearest" });
      const el = document.getElementById(`setlist-song-${itemId}`);
      const container = gridRef.current;
      if (el && container) {
        container.scrollTo?.({
          top: Math.max(0, el.offsetTop - 16),
          behavior: scrollBehavior(),
        });
      } else {
        el?.scrollIntoView?.({ behavior: scrollBehavior(), block: "start" });
      }
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    library.listSongs("popular")
      .then((rows) => {
        if (cancelled) return;
        setHints(copyHints(rows));
        void library.listChartMeta()
          .then((meta) => !cancelled && setFitChoices(fitSongs(rows, meta)))
          .catch(() => undefined);
        // Adding a song makes it more used, which would move it up the list
        // under the pointer: songs already shown keep their places.
        setSuggested((before) => {
          const fresh = rows.slice(0, SUGGESTED_SONGS);
          const byId = new Map(rows.map((r) => [r.id, r]));
          const kept = before.flatMap((b) => byId.get(b.id) ?? []);
          const keptIds = new Set(kept.map((r) => r.id));
          return [...kept, ...fresh.filter((r) => !keptIds.has(r.id))].slice(0, SUGGESTED_SONGS);
        });
      })
      .catch(() => undefined);
    library.listChartKeys()
      .then((keys) => {
        if (!cancelled) setChartKeys(keys);
      })
      .catch(() => undefined);
    library.listReadings()
      .then((rows) => {
        if (!cancelled) setReadings(rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [library, loadKey]);

  const nameSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameDirty = useRef(false);
  // Unlike `nameDirty`, never reset by the autosave: a name typed on this
  // visit means the service is wanted, even with no songs in it yet.
  const renamed = useRef(false);
  /** The name as last saved, for putting back an emptied box. */
  const savedName = useRef("");
  const everHadSongs = useRef(false);
  if (detail && detail.items.length > 0) everHadSongs.current = true;

  const pointer = useSensor(PointerSensor, { activationConstraint: { distance: 4 } });
  const keyboard = useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates });
  // Only a phone row has a grip to drag from with the keyboard; on a wide
  // screen the whole row is the drag area, and Enter or Space there belongs
  // to its buttons.
  const sensors = useSensors(pointer, phone ? keyboard : null);

  // Initial load
  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    library.getSetlist(setlistId)
      .then((d) => {
        if (cancelled) return;
        if (!d) {
          setError("This service was deleted.");
          return;
        }
        setDetail(d);
        setName(d.name);
        savedName.current = d.name;
        if (d.items.length > 0) {
          setActiveItemId(d.items[0]!.id);
          setSelectedSlide({ itemId: d.items[0]!.id, slideIdx: 0 });
        }
        // A passage added by an assistant (or on the web) has only its
        // reference; the Bible here fills in the text.
        if (platform.fillVerses && !readOnly) {
          void platform.fillVerses(d)
            .then((filled) => (filled && !cancelled ? refresh() : undefined))
            .catch(() => undefined);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `refresh` changes with the view; loading once per service is enough.
  }, [library, setlistId]);

  useEffect(() => {
    if (!detail || detail.items.length === 0) return;
    if (!selectedSlide || !detail.items.some((i) => i.id === selectedSlide.itemId)) {
      const firstId = detail.items[0]!.id;
      setActiveItemId(firstId);
      setSelectedSlide({ itemId: firstId, slideIdx: 0 });
    }
  }, [detail, selectedSlide]);

  // Arrow-key slide navigation across songs in the service.
  useEffect(() => {
    if (!detail || detail.items.length === 0) return;
    function onKeyDown(ev: KeyboardEvent) {
      if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
      if (!ev.key.startsWith("Arrow") || isTypingTarget(ev.target)) return;
      if (keyboardDrag) return;
      const items = detail!.items;
      const songs = items.map((item) => ({
        id: item.id,
        slideCount:
          gridRef.current?.querySelectorAll(
            `[data-song-block-id="${item.id}"] [data-testid="setlist-slide-card"]`,
          ).length ?? 0,
      }));
      const cur = selectedSlide ?? { itemId: activeItemId ?? items[0]!.id, slideIdx: 0 };
      ev.preventDefault();
      const next = slideAfterArrow(ev.key, songs, cur);
      if (next) selectSlide(next.itemId, next.slideIdx);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detail, selectedSlide, activeItemId, selectSlide, keyboardDrag]);
  // The initial load above covers mount, so skip the first run.
  const seenLoadKey = useRef(loadKey);
  useEffect(() => {
    if (seenLoadKey.current === loadKey) return;
    seenLoadKey.current = loadKey;
    void refresh().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey]);

  // Search results: titles, lyrics, topics and filters ("easter songs we
  // haven't played lately"), the same search as the library's.
  const { result: found, stale: searching } = useSmartSearch(searchQuery, loadKey);

  // Name autosave
  useEffect(() => {
    if (!nameDirty.current) return;
    if (nameSaveTimer.current) clearTimeout(nameSaveTimer.current);
    nameSaveTimer.current = setTimeout(() => {
      void persistName();
    }, NAME_AUTOSAVE_MS);
    return () => {
      if (nameSaveTimer.current) clearTimeout(nameSaveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  /** A new date; a name still made from the old date follows it. */
  const nameNow = useRef(name);
  nameNow.current = name;
  async function changeDate(date: string) {
    // Picking a date means this service is wanted, even with nothing in it yet.
    renamed.current = true;
    try {
      await library.setServiceDate(setlistId, date);
      setDetail((d) => (d ? { ...d, service_date: date } : d));
      const current = nameNow.current;
      const others = (await library.listSetlists()).filter((s) => s.id !== setlistId).map((s) => s.name);
      const next = nameForDate(current.trim(), date, others);
      if (next !== current) {
        nameNow.current = next;
        setName(next);
        await library.renameSetlist(setlistId, next);
        savedName.current = next;
      }
    } catch (err) {
      toast.error(`Couldn't change the date: ${err instanceof Error ? err.message : err}`);
      throw err;
    }
  }
  const dateField = useServiceDateField(detail?.service_date, changeDate);
  const [addingDate, setAddingDate] = useState(false);

  async function persistName() {
    if (!detail || !nameDirty.current) return;
    try {
      // An emptied name isn't saved; leaving the box puts the last one back.
      if (!name.trim()) return;
      await library.renameSetlist(setlistId, name.trim());
      savedName.current = name.trim();
      nameDirty.current = false;
    } catch (err) {
      toast.error(`Rename failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  // Leaving another way (the sidebar, say) gets the same tidy-up as the back
  // button: an untouched new service goes, and a half-typed name is kept.
  const leftByButton = useRef(false);
  const onLeave = useRef<() => void>(() => undefined);
  onLeave.current = () => {
    if (leftByButton.current) return;
    if (shouldDiscardOnBack({ justCreated, renamed: renamed.current, hadSongs: everHadSongs.current })) {
      void library.deleteSetlist(setlistId).catch(() => undefined);
    } else if (nameDirty.current) {
      void persistName();
    }
  };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // StrictMode unmounts and remounts at once in development; only a
      // builder still gone a moment later has really been left.
      setTimeout(() => {
        if (!mounted.current) onLeave.current();
      }, 0);
    };
  }, []);

  /** Read the service again. `refill`: a passage's reference was just
   * corrected, so its verses are looked up again (only then: a passage the
   * Bible here can't fill would slow every change). */
  async function refresh(refill = false) {
    const d = await library.getSetlist(setlistId);
    // Deleted while open (by Ask, or on another computer): say so, rather
    // than keep editing something that's gone.
    if (!d) {
      setError("This service was deleted.");
      return;
    }
    setDetail(d);
    if (refill && platform.fillVerses && !readOnly && d.items.some(needsVerses)) {
      if (await platform.fillVerses(d).catch(() => false)) {
        const filled = await library.getSetlist(setlistId);
        if (filled) setDetail(filled);
      }
    }
  }

  /** `key`: played in this one for the service, not its own. */
  async function handleAdd(song: SongRow, key: string | null = null) {
    // Adding from the search keeps it open, even when it was only open
    // because the service was empty: the next song is one click away.
    if (!phone) setSearchOpen(true);
    try {
      const itemId = await library.addSong(setlistId, song.id);
      undo.push(() => takeOut([itemId]));
      // A key this library can't write (an old import's): it's in all the same.
      const keyed = !key || (await library.setItemKey(setlistId, itemId, key).then(() => true, () => false));
      setSearchQuery("");
      await refresh();
      if (!keyed) toast.show(`Added ${song.title} in its usual key.`);
      else if (phone) toast.success(`Added ${song.title}.`, 2000);
    } catch (err) {
      toast.error(`Add failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  // Song files dropped on the service: into the library, then onto the end
  // of this service — unless the song is already in it.
  const songFiles = useSongFileImport({
    serviceName: name,
    dropHint: "Drop song files to add them to this service",
    onImported: (message, songIds) => void addImported(message, songIds),
  });
  // Someone who can't change the service can't drop songs into it.
  const fileDrop = readOnly ? null : songFiles;
  const tools = (platform.useTools ?? NO_TOOLS)({ setlistId, name, itemCount: detail?.items.length ?? 0 });

  async function addImported(message: string, songIds: string[]) {
    try {
      const fresh = await library.getSetlist(setlistId);
      const inService = new Set((fresh ?? detail)?.items.map((i) => i.song_id) ?? []);
      const toAdd = songIds.filter((id) => !inService.has(id));
      const added: string[] = [];
      for (const id of toAdd) added.push(await library.addSong(setlistId, id));
      if (added.length > 0) undo.push(() => takeOut(added));
      await refresh();
      library.listChartKeys().then(setChartKeys).catch(() => undefined);
      const already = songIds.length - toAdd.length;
      toast.success(
        [
          message !== "Imported nothing." && message,
          toAdd.length > 0 && `Added ${toAdd.length} to this service.`,
          already > 0 && `${already} already in it.`,
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (err) {
      toast.error(`Add failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  /** Passages and text land after the selected item, where the planner is
   * working, rather than at the end; several in a row stay in order. */
  async function addAfterSelection(
    adds: { kind: "scripture" | "text"; content: object; slidesOverride?: string }[],
  ): Promise<boolean> {
    let after = selectedSlide?.itemId ?? activeItemId ?? detail?.items[detail.items.length - 1]?.id ?? null;
    let first: string | null = null;
    const added: string[] = [];
    try {
      for (const a of adds) {
        const id = await library.addServiceItem(setlistId, a.kind, a.content, {
          slidesOverride: a.slidesOverride ?? null,
          afterItemId: after,
        });
        first ??= id;
        after = id;
        added.push(id);
      }
      undo.push(() => takeOut(added));
      setSearchQuery("");
      await refresh();
      if (first) scrollToSong(first);
      return true;
    } catch (err) {
      toast.error(`Add failed: ${err instanceof Error ? err.message : err}`);
      return false;
    }
  }

  function handleAddPassages(passages: ScripturePassage[]) {
    return addAfterSelection(passages.map((p) => ({ kind: "scripture", content: scriptureFromPassage(p) })));
  }

  function handleNewText(title: string) {
    const t = title.trim() || "Text";
    return addAfterSelection([{ kind: "text", content: { title: t }, slidesOverride: textSlides([t]) }]);
  }

  function handleAddReading(r: ReadingRow) {
    if (!phone) setSearchOpen(true);
    return addAfterSelection([
      { kind: "text", content: { title: r.title }, slidesOverride: readingSlides(r.body_text) },
    ]);
  }

  /** Play a song in another key for this service (null: its own key). */
  async function handleKeyChange(item: SetlistItemWithSong, key: string | null, record = true) {
    const was = item.song_key ?? null;
    if (record && was !== key) undo.push(() => handleKeyChange({ ...item, song_key: key }, was, false));
    setDetail((d) => d && { ...d, items: d.items.map((it) => (it.id === item.id ? { ...it, song_key: key } : it)) });
    try {
      await library.setItemKey(setlistId, item.id, key);
    } catch (err) {
      toast.error(`Couldn't change the key: ${err instanceof Error ? err.message : err}`);
      await refresh();
    }
  }

  // ⌘Z on this page (`undo.ts`): its entries go when the page closes.
  const undo = useUndo();

  /** Take out items this page just added (the undo of adding them). */
  async function takeOut(itemIds: string[]) {
    try {
      for (const id of itemIds) await library.removeItem(setlistId, id);
      await refresh();
    } catch (err) {
      toast.error(`Couldn't undo: ${err instanceof Error ? err.message : err}`);
    }
  }

  // An Undo outlives nothing: once this page closes (Start service, Back), the
  // service may be running, so its toast goes with the page.
  // Every one of them: each Undo puts back its own item.
  const undoToasts = useRef(new Set<number>());
  const dismissToast = toast.dismiss;
  useEffect(() => {
    const open = undoToasts.current;
    return () => open.forEach((t) => dismissToast(t));
  }, [dismissToast]);

  /** From the search: in the service twice, the later one goes. */
  function handleRemoveSong(songId: string) {
    const item = detail?.items.filter((i) => i.song_id === songId).pop();
    return item && handleRemove(item.id);
  }

  /** Out of the service, with Undo: a stray tap on a phone shouldn't cost a song's key and edits. */
  async function handleRemove(itemId: string) {
    const items = detail?.items ?? [];
    const item = items.find((i) => i.id === itemId);
    if (!item) return;
    const order = items.map((i) => i.id);
    // A slide edit still waiting to save belongs to what Undo puts back, not
    // to the removed item.
    const unsaved = pendingSlideEdits.current.get(itemId)?.();
    const slides = keptSlides(item, unsaved ?? item.slides_override);
    // A keyboard user keeps their place in the running order: on the next item.
    const at = order.indexOf(itemId);
    const nextId = order[at + 1] ?? order[at - 1];
    // (Only from the outline: after a mouse remove, the slides keep the keys.)
    const inRail = !!document.activeElement?.closest("[data-rail-item-id]");
    try {
      await library.removeItem(setlistId, itemId);
      await refresh();
    } catch (err) {
      toast.error(`Remove failed: ${err instanceof Error ? err.message : err}`);
      return;
    }
    if (inRail && nextId) {
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(`[data-rail-item-id="${nextId}"] button:not([aria-label^="Move"])`)?.focus();
      });
    }
    const putItBack = async () => {
      try {
        // Back as it was: same song, key, slide edits and look, in the same place.
        const again =
          item.kind === "song" && item.song_id
            ? await library.addSong(setlistId, item.song_id)
            : await library.addServiceItem(setlistId, itemKind(item) as "scripture" | "text", JSON.parse(item.content ?? "{}") as object);
        if (item.song_key) await library.setItemKey(setlistId, again, item.song_key);
        if (slides !== null) await library.setItemSlides(setlistId, again, slides);
        if (item.look) await library.setItemLook(setlistId, again, item.look);
        // The service as it is now: other things may have gone or come since.
        const now = (await library.getSetlist(setlistId))?.items.map((i) => i.id) ?? [];
        await library.reorderItems(setlistId, putBack(order, item.id, now, again));
        await refresh();
      } catch (err) {
        toast.error(`Couldn't put it back: ${err instanceof Error ? err.message : err}`);
      }
    };
    // The toast's Undo and ⌘Z are the same entry, whichever comes first.
    let toastId = 0;
    const entry = undo.push(putItBack, () => toast.dismiss(toastId));
    toastId = toast.show(`Removed ${itemLabel(item)}.`, { duration: UNDO_MS, action: { label: "Undo", onClick: () => void runUndo(entry) } });
    undoToasts.current.add(toastId);
  }

  async function handleDelete() {
    const ok = await confirm({
      title: `Delete "${name || "this service"}"?`,
      message: "It goes from every device. Its songs stay in the library.",
      confirmLabel: "Delete",
      variant: "destructive",
    });
    if (!ok) return;
    try {
      leftByButton.current = true;
      await library.deleteSetlist(setlistId);
      onClose();
    } catch (err) {
      leftByButton.current = false;
      toast.error(`Delete failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  /** A copy dated and named for the week after, opened. */
  async function handleCopy() {
    if (!detail || !onOpenService) return;
    if (nameDirty.current) await persistName().catch(() => undefined);
    await serviceActions.copy(setlistId, { name: name.trim() || detail.name });
  }

  async function handleDragEnd(event: DragEndEvent) {
    if (!detail) return;
    const { active, over } = event;
    const draggedId = String(active.id);
    if (!over || active.id === over.id) {
      if (!phone) scrollToSong(draggedId);
      return;
    }
    const oldIdx = detail.items.findIndex((i) => i.id === active.id);
    const newIdx = detail.items.findIndex((i) => i.id === over.id);
    if (oldIdx < 0 || newIdx < 0) return;

    // Optimistic update + follow the dragged song in the center slide grid
    const reordered = arrayMove(detail.items, oldIdx, newIdx);
    const before = detail.items.map((i) => i.id);
    undo.push(async () => {
      try {
        // Back in the old order; anything added since stays at the end.
        await library.reorderItems(setlistId, before);
        await refresh();
      } catch (err) {
        toast.error(`Couldn't undo: ${err instanceof Error ? err.message : err}`);
      }
    });
    setDetail({ ...detail, items: reordered });
    if (!phone) scrollToSong(draggedId);

    try {
      await library.reorderItems(
        setlistId,
        reordered.map((i) => i.id),
      );
    } catch (err) {
      toast.error(`Reorder failed: ${err instanceof Error ? err.message : err}`);
      // Revert on failure
      void refresh();
    }
  }

  /** One place up or down: the outline's right-click Move up / Move down. */
  function moveItem(itemId: string, by: -1 | 1) {
    const items = detail?.items ?? [];
    const at = items.findIndex((i) => i.id === itemId);
    const to = items[at + by];
    if (at < 0 || !to) return;
    void handleDragEnd({ active: { id: itemId }, over: { id: to.id } } as unknown as DragEndEvent);
  }

  if (error) {
    return (
      <div className={cn("flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground", className)}>
        <span>{error}</span>
        <Button variant="outline" size="sm" onClick={onClose}>
          Back
        </Button>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className={className}>
        <Skeleton label="Loading service…" shape="slides" />
      </div>
    );
  }

  async function handleEditSong(item: SetlistItemWithSong) {
    // Leaving unmounts the builder, which would drop a pending rename.
    leftByButton.current = true;
    if (nameDirty.current) await persistName();
    onEditSong?.(item.song_id!, item);
  }

  async function handleBack() {
    leftByButton.current = true;
    // "New service" then straight back out leaves nothing worth keeping, so
    // the list doesn't fill with empty drafts.
    if (shouldDiscardOnBack({ justCreated, renamed: renamed.current, hadSongs: everHadSongs.current })) {
      await library.deleteSetlist(setlistId).catch(() => undefined);
    } else if (nameDirty.current) {
      await persistName();
    }
    onClose();
  }

  const itemSongIds = new Set(detail.items.map((i) => i.song_id));
  const visibleSongs =
    searchQuery.trim() === ""
      ? suggested // added songs stay put (ticked), so the next click lands where aimed
      : (found?.songs ?? []);
  const q = searchQuery.trim().toLowerCase();
  const checkedPassage = q === "" ? null : checkReference(searchQuery);
  const typedPassage = checkedPassage && "reference" in checkedPassage ? checkedPassage.reference : null;
  const visibleReadings = readings.filter(
    (r) => q === "" || r.title.toLowerCase().includes(q) || r.body_text.toLowerCase().includes(q),
  );

  // An empty service needs the search to get started, so it stays open
  // (on a phone it opens from the Add button instead).
  function openSearch(tab: "songs" | "scripture") {
    setRightTab(tab);
    setSearchOpen(true);
  }

  const hasMenu = !readOnly || !!tools.menuItems;
  const crowded = searchShown && width < CROWDED_WINDOW_PX;

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-background px-4 py-2.5 pt-[calc(0.625rem+env(safe-area-inset-top))]">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void handleBack()}
          title={`Back to ${backLabel}`}
          aria-label="Back"
          className="h-9 shrink-0 gap-1.5 px-2.5 text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11"
        >
          <ArrowLeft className="size-4" />
          {!phone && <span className="text-xs font-medium">{backLabel}</span>}
        </Button>
        {readOnly ? (
          <h1 className="min-w-0 truncate text-base font-semibold">{name || "Untitled service"}</h1>
        ) : (
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              nameDirty.current = true;
              renamed.current = true;
            }}
            onBlur={() => {
              if (!name.trim()) {
                setName(savedName.current);
                nameDirty.current = false;
                return;
              }
              void persistName();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            enterKeyHint="done"
            aria-label="Service name"
            data-testid="service-name"
            placeholder="Untitled service"
            className="h-9 min-w-0 max-w-md text-base font-semibold [@media(pointer:coarse)]:h-11"
          />
        )}
        {!phone && dateAndCount()}
      </div>
      <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        {tools.actions}
        {hasMenu && (
          <Menu label="More options">
            {tools.menuItems}
            {!readOnly && onOpenService && (
              <MenuItem icon={<Copy />} onSelect={() => void handleCopy()}>
                Copy for the next service
              </MenuItem>
            )}
            {!readOnly && (
              <>
                {(tools.menuItems || onOpenService) && <MenuSeparator />}
                <MenuItem icon={<Trash2 />} onSelect={() => void handleDelete()} destructive>
                  Delete service
                </MenuItem>
              </>
            )}
          </Menu>
        )}
      </div>
      {phone && <div className="flex w-full items-center gap-2 pl-11">{dateAndCount()}</div>}
      {tools.extra}
    </header>
  );

  function dateAndCount() {
    return (
      <>
        {readOnly ? (
          detail!.service_date && (
            <span className="shrink-0 text-sm text-muted-foreground">{shortServiceDate(detail!.service_date)}</span>
          )
        ) : addingDate ? (
          <Input
            type="date"
            {...dateField}
            onBlur={() => {
              dateField.onBlur();
              setAddingDate(false);
            }}
            autoFocus
            aria-label="Service date"
            data-testid="service-date"
            title="The day this service is for"
            className="h-9 w-auto shrink-0 text-sm [@media(pointer:coarse)]:h-11"
          />
        ) : detail!.service_date ? (
          // The day as people say it ("Sun 6 Dec"); a click opens the date box.
          <Button
            variant="ghost"
            size="sm"
            className="h-9 shrink-0 px-2 text-sm font-normal text-muted-foreground [@media(pointer:coarse)]:h-11"
            onClick={() => setAddingDate(true)}
            aria-label="Service date"
            data-testid="service-date"
            title="Change the day this service is for"
          >
            {shortServiceDate(detail!.service_date)}
          </Button>
        ) : (
          // Made before services had dates. An empty date box shows today's
          // date greyed out in WebKit, which reads as "this is today".
          <Button variant="outline" size="sm" className="h-9 shrink-0 [@media(pointer:coarse)]:h-11" onClick={() => setAddingDate(true)}>
            <CalendarPlus className="size-4" />
            Add date
          </Button>
        )}
        {/* Beside the list, its heading counts the items; a phone shows one or the other. */}
        {phone && (
          <span className="min-w-0 truncate text-xs text-muted-foreground" title={itemCountLabel(detail!.items)}>
            {itemCountLabel(detail!.items)}
          </span>
        )}
      </>
    );
  }

  const order = (
    <div className="min-h-0 flex-1 overflow-y-auto py-1">
      {detail.items.length === 0 ? (
        <div className="px-3 py-6 text-center text-xs text-muted-foreground">
          Nothing in this service yet.
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          accessibility={{ announcements: railAnnouncements(detail.items) }}
          onDragStart={(e) => setKeyboardDrag(e.activatorEvent instanceof KeyboardEvent)}
          onDragCancel={() => setKeyboardDrag(false)}
          onDragEnd={(e) => {
            setKeyboardDrag(false);
            void handleDragEnd(e);
          }}
        >
          <SortableContext items={detail.items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
            <ul className={cn(phone ? "divide-y divide-border" : "space-y-0.5 px-1")} data-testid="service-items">
              {detail.items.map((it, idx) => (
                <SortableRailItem
                  key={it.id}
                  item={it}
                  number={idx + 1}
                  chartKey={it.song_id ? (chartKeys[it.song_id] ?? null) : null}
                  hint={it.song_id ? hints.get(it.song_id) : undefined}
                  onKeyChange={(key) => void handleKeyChange(it, key)}
                  active={!phone && activeItemId === it.id}
                  large={phone}
                  readOnly={readOnly}
                  onSelect={() => {
                    // On a phone, and for someone who reads rather than plans
                    // (the band), a song opens as its chords, not its
                    // projector slides: those are under "Slides".
                    if ((phone || readOnly) && onEditSong && it.kind === "song" && it.song_id) {
                      void handleEditSong(it);
                      return;
                    }
                    if (phone) setPhoneView("slides");
                    scrollToSong(it.id);
                  }}
                  onRemove={() => void handleRemove(it.id)}
                  onMove={(by) => moveItem(it.id, by)}
                  first={idx === 0}
                  last={idx === detail.items.length - 1}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );

  const slides = (
    <div
      ref={gridRef}
      onWheel={() => (followScroll.current = true)}
      onTouchMove={() => (followScroll.current = true)}
      onPointerDownCapture={() => (followScroll.current = true)}
      onKeyDownCapture={() => (followScroll.current = true)}
      onScroll={(e) => {
        if (!followScroll.current) return;
        const container = e.currentTarget;
        const blocks = container.querySelectorAll<HTMLElement>("[data-song-block-id]");
        const threshold = container.scrollTop + 80;
        let currentId: string | null = null;
        for (const block of blocks) {
          if (block.offsetTop <= threshold) {
            currentId = block.dataset.songBlockId ?? null;
          } else {
            break;
          }
        }
        if (!currentId && blocks.length > 0) {
          currentId = blocks[0]!.dataset.songBlockId ?? null;
        }
        if (currentId && currentId !== activeItemId) {
          setActiveItemId(currentId);
        }
      }}
      className={cn("relative h-full overflow-y-auto py-4", phone ? "px-4" : "px-6")}
    >
      {detail.items.length === 0 ? (
        <div className="flex h-full items-center justify-center px-8 text-center text-sm text-muted-foreground">
          {readOnly
            ? "Nothing in this service yet."
            : phone
              ? "Nothing in this service yet. Tap Add to put songs, passages and text slides in it."
              : "Find songs, passages and text slides on the right to add them."}
        </div>
      ) : (
        detail.items.map((it, idx) => (
          <SetlistSongSlides
            key={it.id}
            item={it}
            number={idx + 1}
            chartKey={it.song_id ? (chartKeys[it.song_id] ?? null) : null}
            hasChords={!!it.song_id && it.song_id in chartKeys}
            onKeyChange={(key) => void handleKeyChange(it, key)}
            selectedSlideIdx={selectedSlide?.itemId === it.id ? selectedSlide.slideIdx : null}
            onSelectSlide={(slideIdx) => selectSlide(it.id, slideIdx)}
            onChanged={(how) => refresh(how?.refill)}
            onRemoveSong={() => void handleRemove(it.id)}
            onMoveItem={(by) => moveItem(it.id, by)}
            first={idx === 0}
            last={idx === detail.items.length - 1}
            pendingEdits={pendingSlideEdits.current}
            onEditSong={onEditSong ? () => void handleEditSong(it) : undefined}
            openSongLabel={openSongLabel}
            readOnly={readOnly}
            canEditSongs={canEditSongs}
          />
        ))
      )}
    </div>
  );

  const BiblePanel = platform.BiblePanel;
  /** A song to pick; `fit`: under "Fits next", why and in which key. */
  const songResult = (song: SongRow, fit?: FitSuggestion<FitSong>) => {
    const alreadyIn = itemSongIds.has(song.id);
    const songKey = fit ? fit.key : (chartKeys[song.id] ?? null);
    const add = () => {
      // Adding brings new songs under "Fits next": the second click of a
      // double click could land on one of them.
      const now = Date.now();
      if (lastAdd.current.id !== song.id && now - lastAdd.current.at < DOUBLE_CLICK_MS) return;
      lastAdd.current = { id: song.id, at: now };
      // Added in the key it was suggested in, not the song's usual one.
      return handleAdd(song, fit?.key ?? null);
    };
    const name = `${fit ? "fit" : "song"}:${song.id}`;
    const armed = armedAdd === name;
    const open = alreadyIn && openSong?.id === song.id;
    return (
      <li key={song.id} className={cn("flex flex-wrap items-center rounded-md", open && "bg-accent ring-1 ring-primary")}>
        <button
          type="button"
          onClick={(e) => {
            if (alreadyIn) return toggleSong(e, song.id);
            pickResult(e, name, () => void add());
            // Added, it leaves "Fits next": the keyboard's cursor with it.
            if (fit && e.detail === 0) songSearchRef.current?.focus();
          }}
          aria-expanded={alreadyIn ? open : undefined}
          aria-label={armed ? `Add ${song.title}` : undefined}
          data-result
          data-armed={armed || undefined}
          className={cn(
            "group flex min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-2 text-left transition-colors hover:bg-accent/40 [@media(pointer:coarse)]:min-h-12",
            armed && "bg-accent ring-1 ring-primary hover:bg-accent",
          )}
        >
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">
              <SongTitle title={song.title} hint={hints.get(song.id)} />
            </div>
            {armed ? (
              <AgainToAdd />
            ) : (
              <div
                className={cn(
                  "truncate text-xs text-muted-foreground",
                  !fit && found?.reasons[song.id] && searchQuery.trim() !== "" && "italic",
                )}
              >
                {fit?.reason || (searchQuery.trim() !== "" && found?.reasons[song.id]) || firstLine(song.body_text)}
              </div>
            )}
          </div>
          {songKey && (
            <KeyBadge songKey={songKey} className={phone ? "size-6 text-xs" : "size-5 text-xs"} />
          )}
          {alreadyIn && (
            // Where the "+" was, so tapping there still does something.
            <span title="In the service" className="-my-2 -mr-3 flex size-8 shrink-0 items-center justify-center [@media(pointer:coarse)]:size-11">
              <Check aria-label="In the service" className="size-4 shrink-0" />
            </span>
          )}
        </button>
        {/* The "+" adds at once; the row takes a second click
            (a stray double click never adds twice). A song
            already in the service has no "+": its row opens. */}
        {!alreadyIn && <AddButton label={`Add ${song.title}`} onClick={() => { setArmedAdd(null); return add(); }} />}
        {open && (
          <div className="flex w-full gap-2 px-3 pb-2">
            <Button
              variant="outline"
              size="sm"
              autoFocus={openSong.byKey}
              className="flex-1 [@media(pointer:coarse)]:h-11"
              onClick={(e) => songAction(e, () => void handleAdd(song))}
            >
              Add again
            </Button>
            {/* In more than once, which one goes is chosen in the service. */}
            {detail?.items.filter((i) => i.song_id === song.id).length === 1 && (
              <Button
                variant="outline"
                size="sm"
                className="flex-1 text-destructive hover:text-destructive [@media(pointer:coarse)]:h-11"
                onClick={(e) => songAction(e, () => void handleRemoveSong(song.id))}
              >
                Remove from service
              </Button>
            )}
          </div>
        )}
      </li>
    );
  };

  const search = (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      <div className="flex items-center gap-1 border-b border-border px-3 pt-2">
        {(["songs", "scripture"] as const).map((id) => (
          <button
            key={id}
            type="button"
            data-testid={`setlist-tab-${id}`}
            onClick={() => setRightTab(id)}
            className={cn(
              "-mb-px border-b-2 px-2.5 pb-1.5 text-xs font-medium [@media(pointer:coarse)]:px-4 [@media(pointer:coarse)]:pb-2.5 [@media(pointer:coarse)]:text-sm",
              rightTab === id
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {id === "songs" ? "Songs" : "Bible"}
          </button>
        ))}
        {phone ? (
          // Everything picked is already in the service: this only goes back to it.
          <Button size="sm" className="mb-2 ml-auto h-11 px-5" onClick={() => setSearchOpen(false)} data-testid="done-adding">
            Done
          </Button>
        ) : narrow && detail.items.length > 0 ? (
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            title="Hide"
            aria-label="Hide song search"
            className="-mt-1.5 ml-auto rounded-md p-1.5 text-muted-foreground transition-colors hover:text-foreground [@media(pointer:coarse)]:p-2.5"
          >
            <PanelRightClose className="size-4" />
          </button>
        ) : null}
      </div>

      <div
        className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", rightTab !== "songs" && "hidden")}
        onKeyDown={resultKeys}
      >
        <div className="border-b border-border px-3 py-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setSearchQuery("")}
              placeholder="Search songs, lyrics or topics…"
              aria-label="Search songs"
              data-page-search
              ref={songSearchRef}
              className="h-9 pl-9 [@media(pointer:coarse)]:h-11"
            />
          </div>
        </div>
        {searchQuery.trim() !== "" && found && (
          <SearchUnderstood
            result={found}
            onRemove={(part) => setSearchQuery(withoutPart(searchQuery, part))}
            className="px-3"
          />
        )}
        <div ref={resultsRef} className="flex-1 overflow-y-auto px-2 py-2">
          {typedPassage && (
            <button
              type="button"
              data-result
              data-testid="find-in-bible"
              onClick={() => {
                setBibleQuery(typedPassage);
                setRightTab("scripture");
              }}
              className="group mb-1 flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 [@media(pointer:coarse)]:min-h-12"
            >
              <BookOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                Find <span className="font-medium">{typedPassage}</span> in the Bible
              </span>
            </button>
          )}
          {searchQuery.trim() === "" && visibleSongs.length === 0 && (
            <div className="px-3 py-3 text-xs text-muted-foreground">
              Type to search your library by title, lyrics or topic.
            </div>
          )}
          {searchQuery.trim() !== "" && searching && visibleSongs.length === 0 && (
            <div className="px-3 py-3 text-xs text-muted-foreground" data-testid="searching">
              Searching…
            </div>
          )}
          {searchQuery.trim() !== "" && !searching && visibleSongs.length === 0 && visibleReadings.length === 0 && !typedPassage && (
            <div className="px-3 py-3 text-xs text-muted-foreground">
              No songs match.
            </div>
          )}
          {fits.length > 0 && (
            <div ref={fitsRef}>
              <h3 className={RESULTS_HEADING}>Fits next</h3>
              <ul className="space-y-0.5" data-testid="fits-next">
                {fits.map((f) => songResult(f.song.row, f))}
              </ul>
              <h3 className={cn(RESULTS_HEADING, "pt-3")}>Most used</h3>
            </div>
          )}
          {/* Old results while new ones load: dimmed and not clickable,
              so a quick click can't land on the wrong song. */}
          <ul className={cn("space-y-0.5", searching && "pointer-events-none opacity-50")} aria-busy={searching || undefined} data-testid="song-results">
            {visibleSongs.map((song) => songResult(song))}
          </ul>
          {visibleReadings.length > 0 && (
            <>
              <h3 className={cn(RESULTS_HEADING, "pt-3")}>Text slides</h3>
              <ul className="space-y-0.5" data-testid="reading-results">
                {visibleReadings.map((r) => (
                  <li key={r.id} className="flex items-center">
                    <button
                      type="button"
                      onClick={(e) => pickResult(e, `reading:${r.id}`, () => void handleAddReading(r))}
                      data-result
                      data-armed={armedAdd === `reading:${r.id}` || undefined}
                      className={cn(
                        "group flex min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-2 text-left transition-colors hover:bg-accent/40 [@media(pointer:coarse)]:min-h-12",
                        armedAdd === `reading:${r.id}` && "bg-accent ring-1 ring-primary hover:bg-accent",
                      )}
                    >
                      <Type className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{r.title}</div>
                        {armedAdd === `reading:${r.id}` ? (
                          <AgainToAdd />
                        ) : (
                          <div className="truncate text-xs text-muted-foreground">{firstLine(r.body_text)}</div>
                        )}
                      </div>
                    </button>
                    <AddButton label={`Add ${r.title}`} onClick={() => { setArmedAdd(null); return handleAddReading(r); }} />
                  </li>
                ))}
              </ul>
            </>
          )}
          {searchQuery.trim() !== "" && !searching && (
            <button
              type="button"
              data-result
              data-testid="new-text-slide"
              onClick={() => void handleNewText(searchQuery)}
              className="group mt-1 flex w-full items-center gap-3 rounded-md border border-dashed border-border px-3 py-2 text-left text-sm transition-colors hover:border-foreground/40 hover:bg-accent/40 [@media(pointer:coarse)]:min-h-12"
            >
              <Type className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                New text slide <span className="font-medium">“{searchQuery.trim()}”</span>
              </span>
              <Plus className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
            </button>
          )}
        </div>
      </div>

      <div className={cn("min-h-0 flex-1", rightTab !== "scripture" && "hidden")}>
        {BiblePanel ? (
          <BiblePanel key={bibleQuery} query={bibleQuery} onAdd={(passages) => void handleAddPassages(passages)} />
        ) : (
          <PassageByReference
            key={bibleQuery}
            initial={bibleQuery}
            onAdd={(reference) => addAfterSelection([{ kind: "scripture", content: { reference } }])}
          />
        )}
      </div>
    </div>
  );

  const rail = (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-xs font-semibold text-muted-foreground">
          Service
        </span>
        <span className="text-xs tabular-nums text-muted-foreground">
          {detail.items.length}
        </span>
      </div>
      {order}
      {/* As on a phone. Cmd/Ctrl+F opens the folded search too, then focuses its box. */}
      {!readOnly && !searchShown && (
        <div className="border-t border-border p-3">
          <Button className="h-9 w-full" onClick={() => openSearch("songs")} data-testid="open-search-songs" data-page-search-opener>
            <Plus className="size-4" /> Add
          </Button>
        </div>
      )}
    </div>
  );

  if (phone) {
    return (
      <div
        ref={measure}
        data-testid="setlist-workspace"
        className={cn("relative flex flex-col overflow-hidden bg-background text-foreground", className)}
        {...fileDrop?.dropProps}
      >
        {fileDrop?.ui}
        {header}
        <div className="flex gap-1 border-b border-border px-3 py-2" role="tablist">
          {(["order", "slides"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={phoneView === v}
              onClick={() => setPhoneView(v)}
              className={cn(
                "h-11 flex-1 rounded-md text-sm font-medium",
                phoneView === v ? "bg-card font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {v === "order" ? "Order" : "Slides"}
            </button>
          ))}
        </div>
        <div className="flex min-h-0 flex-1 flex-col">{phoneView === "order" ? order : slides}</div>
        {/* Always in reach, whichever tab and however long the service. */}
        {!readOnly && (
          <div className="border-t border-border px-4 py-3">
            <Button className="h-11 w-full" onClick={() => openSearch("songs")} data-testid="add-to-service">
              <Plus className="size-4" /> Add
            </Button>
          </div>
        )}
        {searchShown && (
          <div className="absolute inset-0 z-30 flex flex-col bg-background pt-[env(safe-area-inset-top)]" role="dialog" aria-label="Add to service">
            {search}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      ref={measure}
      data-testid="setlist-workspace"
      className={cn("flex flex-col overflow-hidden bg-background text-foreground", className)}
      {...fileDrop?.dropProps}
    >
      {fileDrop?.ui}
      {header}

      <ResizablePanels
        className="flex-1"
        flexIndex={1}
        initialSizes={[240, 0, 340]}
        minSizes={[180, 320, 260]}
        storageKey="setlist_workspace_panels_v1"
        collapsed={[crowded, false, !searchShown]}
      >
        {/* Left rail: the running order (drag to reorder, click to scroll);
            while the search is open in a small window, the slides' numbers show it. */}
        {crowded ? <div /> : rail}

        {/* Center: every slide in the service */}
        {slides}

        {/* Right: Songs & Bible tabs; folded away, "Add" under the order opens it */}
        {readOnly ? (
          <div />
        ) : !searchShown ? (
          <div />
        ) : (
          search
        )}
      </ResizablePanels>
    </div>
  );
}

/** A passage added by its reference; the slides computer fills in the verses. */
function PassageByReference({ onAdd, initial = "" }: { onAdd: (reference: string) => Promise<boolean>; initial?: string }) {
  const [reference, setReference] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      className="space-y-3 px-3 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        const checked = checkReference(reference);
        if ("problem" in checked) return setProblem(checked.problem);
        void onAdd(checked.reference).then((ok) => ok && setReference(""));
      }}
    >
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Passage</span>
        <Input
          value={reference}
          onChange={(e) => {
            setReference(e.target.value);
            setProblem(null);
          }}
          placeholder="John 3:16-17"
          aria-invalid={!!problem}
          autoFocus={initial !== ""}
          className="h-9 [@media(pointer:coarse)]:h-11"
        />
      </label>
      {problem ? (
        <p className="text-xs text-destructive">{problem}</p>
      ) : (
        <p className="text-xs text-muted-foreground">The slides computer fills in the verses from its Bibles.</p>
      )}
      <Button type="submit" className="w-full [@media(pointer:coarse)]:h-11" disabled={!reference.trim()}>
        Add passage
      </Button>
    </form>
  );
}

function SortableRailItem({
  item,
  number,
  chartKey,
  hint,
  onKeyChange,
  active,
  large,
  readOnly,
  onSelect,
  onRemove,
  onMove,
  first = false,
  last = false,
}: {
  item: SetlistItemWithSong;
  number: number;
  chartKey: string | null;
  /** What tells its song from another of the same title. */
  hint?: string;
  onKeyChange: (key: string | null) => void;
  active: boolean;
  /** A phone's full-width list: bigger rows, and a handle to drag by so a
   * swipe still scrolls. */
  large: boolean;
  readOnly: boolean;
  onSelect: () => void;
  onRemove: () => void;
  onMove?: (by: -1 | 1) => void;
  first?: boolean;
  last?: boolean;
}) {
  // With a mouse the whole row is the drag handle; a click still selects,
  // since a drag needs a few pixels of movement first.
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: readOnly,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  const kind = itemKind(item);
  // A text item's slides are its own; only a song or passage can differ from its source.
  const edited = kind !== "text" && item.slides_override !== null;
  const label = itemLabel(item);
  // The row's buttons again, plus moving it without a drag.
  const ctx = useContextMenu(
    () => (
      <>
        <MenuItem icon={<FolderOpen />} onSelect={onSelect}>
          Open
        </MenuItem>
        {onMove && (
          <>
            <MenuItem icon={<ArrowUp />} disabled={first} onSelect={() => onMove(-1)}>
              Move up
            </MenuItem>
            <MenuItem icon={<ArrowDown />} disabled={last} onSelect={() => onMove(1)}>
              Move down
            </MenuItem>
          </>
        )}
        <MenuSeparator />
        <MenuItem icon={<X />} destructive onSelect={onRemove}>
          Remove from service
        </MenuItem>
      </>
    ),
    { disabled: readOnly },
  );

  return (
    <li ref={setNodeRef} style={style} data-rail-item-id={item.id} className={cn(large && "bg-background", ctx.open && "bg-accent/60")} onContextMenu={ctx.onContextMenu}>
      {ctx.menu}
      <div
        {...(large || readOnly ? {} : listeners)}
        className={cn(
          "group flex items-center gap-1.5 rounded-lg px-2 py-2 text-sm transition-colors",
          large && "min-h-14 gap-2 rounded-none px-1 py-1 text-sm",
          isDragging && "cursor-grabbing",
          active
            ? "bg-primary font-semibold text-primary-foreground"
            : "hover:bg-accent",
          large && "text-foreground",
        )}
      >
        {large && !readOnly && (
          <button
            ref={setActivatorNodeRef}
            type="button"
            className="flex h-12 w-10 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground hover:text-foreground active:cursor-grabbing"
            aria-label={`Move ${label} (item ${number})`}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onSelect}
          disabled={!item.song}
          title={label}
          className={cn("flex min-w-0 flex-1 items-center gap-1.5 text-left", large && "min-h-12 gap-2.5")}
        >
          <span className={cn("w-4 shrink-0 tabular-nums text-xs opacity-60", large && "w-5 text-right text-sm")}>
            {large ? number : number.toString().padStart(2, "0")}
          </span>
          {kind === "scripture" && <BookOpen className="size-3.5 shrink-0 text-muted-foreground" aria-label="Bible passage" />}
          {kind === "text" && <Type className="size-3.5 shrink-0 text-muted-foreground" aria-label="Text slide" />}
          <span className="truncate">{hint ? <SongTitle title={label} hint={hint} /> : label}</span>
          {edited && (
            <span title="Edited for this service" className="shrink-0">
              <Pencil className="size-3.5 opacity-70" role="img" aria-label="Edited for this service" />
            </span>
          )}
        </button>
        {kind === "song" &&
          (readOnly ? (
            (item.song_key ?? chartKey) && (
              <KeyBadge songKey={(item.song_key ?? chartKey)!} className={large ? "size-7" : "size-5 text-xs"} />
            )
          ) : (
            <ServiceKeyBadge
              songId={item.song_id}
              originalKey={chartKey}
              serviceKey={item.song_key ?? null}
              onChange={onKeyChange}
              className={large ? "size-7 text-xs" : undefined}
            />
          ))}
        {!readOnly && (
          <button
            type="button"
            onClick={onRemove}
            title="Remove from service"
            aria-label="Remove from service"
            className={cn(
              "shrink-0 rounded p-0.5 text-muted-foreground hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0",
              large && "p-3.5",
            )}
          >
            <X className={large ? "size-4" : "size-3.5"} />
          </button>
        )}
      </div>
    </li>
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

/** Whether leaving the service should delete it: only a brand-new one that
 * was never named and never had a song, even one removed again. */
export function shouldDiscardOnBack(state: {
  justCreated: boolean;
  renamed: boolean;
  hadSongs: boolean;
}): boolean {
  return state.justCreated && !state.renamed && !state.hadSongs;
}

/** How long "Removed … Undo" stays: long enough to notice on a phone. */
const UNDO_MS = 10_000;

/**
 * The order to put a removed item back in, given the service as it is now
 * (`now`, already holding the re-added `again` at the end). It goes after
 * the nearest earlier neighbour still there, else before the nearest later
 * one, else where it was.
 */
export function putBack(before: string[], removed: string, now: string[], again: string): string[] {
  const rest = now.filter((id) => id !== again);
  const at = before.indexOf(removed);
  let index = -1;
  for (let i = at - 1; i >= 0 && index < 0; i--) {
    const found = rest.indexOf(before[i]!);
    if (found >= 0) index = found + 1;
  }
  for (let i = at + 1; i < before.length && index < 0; i++) {
    const found = rest.indexOf(before[i]!);
    if (found >= 0) index = found;
  }
  if (index < 0) index = Math.min(Math.max(at, 0), rest.length);
  rest.splice(index, 0, again);
  return rest;
}

/** The slide edits worth putting back: a text item's one blank stand-in slide isn't one. */
function keptSlides(item: SetlistItemWithSong, slides: string | null): string | null {
  if (slides === null || itemKind(item) !== "text") return slides;
  return parseSlidesOverride(slides)?.some((s) => s.lyrics.trim()) ? slides : null;
}

/** What a screen reader hears while a song is moved: names and places, not ids. */
function railAnnouncements(items: SetlistItemWithSong[]): Announcements {
  const name = (id: string | number) => {
    const item = items.find((i) => i.id === id);
    return item ? itemLabel(item) : "the item";
  };
  const place = (id: string | number) => `${items.findIndex((i) => i.id === id) + 1} of ${items.length}`;
  return {
    onDragStart: ({ active }) => `Picked up ${name(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `${name(active.id)} moved to ${place(over.id)}.` : undefined),
    onDragEnd: ({ active, over }) => (over ? `${name(active.id)} dropped at ${place(over.id)}.` : `${name(active.id)} dropped.`),
    onDragCancel: ({ active }) => `Moving ${name(active.id)} cancelled.`,
  };
}

const DOUBLE_CLICK_MS = 500;
/** How long a picked search result waits for its second click. */
const ARMED_ADD_MS = 5000;

/** A search result's "+": adds at once. 44px on touch. */
function AddButton({ label, onClick }: { label: string; onClick: () => unknown }) {
  // A double click adds once: clicks while the add is still going are ignored.
  const busy = useRef(false);
  return (
    <button
      type="button"
      onClick={() => {
        if (busy.current) return;
        busy.current = true;
        void Promise.resolve(onClick()).finally(() => (busy.current = false));
      }}
      aria-label={label}
      title="Add to the service"
      data-testid="add-result"
      className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:size-11"
    >
      <Plus className="size-4" />
    </button>
  );
}

/** A picked search result's line: the second click or tap adds it. */
function AgainToAdd() {
  return (
    <div className="truncate text-xs font-medium">
      <span className="[@media(pointer:coarse)]:hidden">Click again to add</span>
      <span className="hidden [@media(pointer:coarse)]:inline">Tap again to add</span>
    </div>
  );
}
