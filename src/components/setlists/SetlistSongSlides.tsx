/**
 * Per-setlist slide editor. Expanded under a song row in the setlist builder,
 * it shows the song's slides as a responsive 2–4 column grid that the operator
 * can edit, duplicate, reorder, and append to — **scoped to this setlist only**.
 *
 * Edits are persisted as a `slides_override` JSON blob on the setlist item
 * (`setItemSlides`); the library song is never touched unless the operator
 * explicitly clicks "Save to library". "Reset" clears the override and reverts
 * to the library song's body + default slide order.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
} from "@dnd-kit/sortable";
import { ArrowDown, ArrowUp, BookOpen, ListOrdered, Music, Palette, Pencil, Plus, RotateCcw, Save, Trash2, Type, Undo2, X } from "lucide-react";

import { sectionLabel, type ParsedSection } from "@/lib/parseSong";
import { lookForItem, parseLook, type DisplayLook } from "@/lib/look";
import {
  resolveSlideSequence,
  serializeSlidesOverride,
  slidesToBody,
  sungSlides,
  unknownOrderTags,
  type OverrideSlide,
} from "@/lib/slideSequence";
import {
  itemKind,
  readingBody,
  scriptureContent,
  textContent,
  type ScriptureContent,
} from "@/lib/serviceItemContent";
import type { SetlistItemWithSong } from "@/core/library";
import { checkReference } from "@/core/bibleBooks";
import { needsVerses } from "@/lib/serviceItems";
import { useLibrary } from "@/library/context";
import { useLooks, usePlatform } from "@/components/platform";
import { ItemLookDialog } from "@/components/presentation/LookEditor";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { KeyBadge } from "@/components/KeyBadge";
import { ServiceKeyBadge } from "@/components/ServiceKeyBadge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/lib/confirm";
import { cn } from "@/lib/utils";
import { useToast } from "@/lib/toast";
import { runUndo, useUndo } from "@/lib/undo";
import { SetlistSlideCard } from "@/components/setlists/SetlistSlideCard";
import { MenuItem, MenuSeparator, useContextMenu } from "@/components/ui/Menu";
import { splitAt } from "@/lib/slideSplit";
import { isTypingTarget } from "@/lib/slideKeys";
import { scrollBehavior } from "@/lib/scrollBehavior";

const PERSIST_DEBOUNCE_MS = 600;

/** A song's small header buttons: shown on hover where there's a mouse, always on a touch screen. */
const HEADER_ACTION =
  "rounded p-1 transition-opacity focus-visible:opacity-100 group-hover/song:opacity-100 [@media(hover:hover)]:opacity-0 [@media(pointer:coarse)]:p-2.5";

const TOUCH = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;

/** A song's header buttons: bigger to tap on a touch screen. */
const HEADER_BUTTON = "h-7 gap-1 px-2 text-xs [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:px-3";

interface EditableSlide extends OverrideSlide {
  /** Stable local id for React keys + drag identity. */
  uid: string;
}

interface Props {
  item: SetlistItemWithSong;
  number?: number;
  chartKey?: string | null;
  /** The song has a chord chart: a split then keeps to line breaks. */
  hasChords?: boolean;
  /** Change the song's key for this service; without it the key only shows. */
  onKeyChange?: (key: string | null) => void;
  selectedSlideIdx?: number | null;
  onSelectSlide?: (slideIdx: number) => void;
  /** Refresh the parent setlist (after save-to-library / reset / inline edit). */
  /** Saved: read the service again. `refill`: a passage's reference changed. */
  onChanged: (how?: { refill?: boolean }) => void;
  onRemoveSong?: () => void;
  /** One place up or down in the service (the header's right-click). */
  onMoveItem?: (by: -1 | 1) => void;
  first?: boolean;
  last?: boolean;
  /** Where the builder can take a slide edit still waiting to save (for Undo). */
  pendingEdits?: Map<string, () => string | undefined>;
  /** Open the song in the full editor. */
  onEditSong?: (songId: string) => void;
  /** What the button for that says. */
  openSongLabel?: string;
  /** Only to look at: someone who can't change the service. */
  readOnly?: boolean;
  /** "Save to library" changes the library, which some roles can't. */
  canEditSongs?: boolean;
}

let uidCounter = 0;
function nextUid(): string {
  uidCounter += 1;
  return `s${uidCounter}`;
}

/** The library song's slides, as the editable starting point. */
function songSlides(item: SetlistItemWithSong): EditableSlide[] {
  return sungSlides(item.song, null).map((s) => ({ ...s, uid: nextUid() }));
}

function initialSlides(item: SetlistItemWithSong): EditableSlide[] {
  return sungSlides(item.song, item.slides_override).map((s) => ({ ...s, uid: nextUid() }));
}

export function SetlistSongSlides({
  item,
  number,
  chartKey,
  hasChords = false,
  onKeyChange,
  selectedSlideIdx,
  onSelectSlide,
  onChanged,
  onRemoveSong,
  onMoveItem,
  first,
  last,
  pendingEdits,
  onEditSong,
  openSongLabel = "Edit song",
  readOnly = false,
  canEditSongs = true,
}: Props) {
  const library = useLibrary();
  const toast = useToast();
  const confirm = useConfirm();
  const [slides, setSlides] = useState<EditableSlide[]>(() => initialSlides(item));
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [localSelectedIdx, setLocalSelectedIdx] = useState<number | null>(null);
  /** Slides picked with Cmd/Ctrl- or Shift-click, as well as the selected one. */
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  /** What a screen reader hears after a move or delete made from the keyboard. */
  const [said, setSaidText] = useState("");
  // The same words twice ("Slide deleted.") must be heard twice: clear first.
  const setSaid = (text: string) => {
    setSaidText("");
    requestAnimationFrame(() => setSaidText(text));
  };
  const activeSelectedIdx =
    selectedSlideIdx !== undefined ? selectedSlideIdx : localSelectedIdx;
  // Undo works on this list while it's open. Once it closes (another item,
  // Back, Start service) the edit has been saved and the toast goes with it.
  // One per delete: Cmd+Z, pressed again, puts back the one before.
  const undoToasts = useRef(new Set<number>());
  const undo = useUndo();
  /** The slide being typed in, so a run of typing is one undo. */
  const lastTyped = useRef<string | null>(null);
  const dismissToast = toast.dismiss;
  useEffect(() => {
    const open = undoToasts.current;
    return () => open.forEach((t) => dismissToast(t));
  }, [dismissToast]);

  useEffect(() => {
    if (selectedSlideIdx === null && editingUid !== null) {
      setEditingUid(null);
    }
  }, [selectedSlideIdx, editingUid]);
  // Whether this item currently has setlist-scoped edits. Tracked locally
  // (not from the `item` prop) because edits made in this session persist the
  // override without triggering a parent refresh — the prop would stay stale,
  // leaving Reset wrongly disabled and the banner wrongly reading "Editing".
  const [hasOverride, setHasOverride] = useState(item.slides_override !== null);
  const kind = itemKind(item);
  const scripture = scriptureContent(item);
  // A text item's slides *are* its edits; there is no library copy to differ from.
  const editsShowAsOverride = kind !== "text" && hasOverride;
  // An item's own look: on the presenting computer, for now.
  const { itemLooks } = usePlatform();
  // A passage still waiting for its verses shows a placeholder: editing it
  // would put the placeholder on the screen instead of the verses.
  const waiting = needsVerses(item);
  const cardsLocked = readOnly || waiting;
  const [ownTextOpen, setOwnTextOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);

  // The source changed underneath (a passage's text filled in or replaced,
  // a library song edited elsewhere): show it, unless this service has its
  // own edits, which win.
  const sourceBody = item.song?.body_text;
  const firstSource = useRef(true);
  useEffect(() => {
    if (firstSource.current) {
      firstSource.current = false;
      return;
    }
    if (!hasOverride) setSlides(songSlides(item));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the source text changes
  }, [sourceBody]);

  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Skip persisting the very first render (the slides we loaded are already
  // what's stored — either the override or, for an untouched item, nothing).
  const dirtyRef = useRef(false);
  // Latest slides, so the unmount-flush closure doesn't capture a stale list.
  const latestRef = useRef(slides);
  const pendingRef = useRef(false);
  latestRef.current = slides;

  const sensors = useSensors(
    // On a touch screen a swipe across the slides scrolls them: a slide is
    // dragged after a press and hold.
    useSensor(PointerSensor, { activationConstraint: TOUCH ? { delay: 250, tolerance: 8 } : { distance: 4 } }),
  );

  function flush() {
    if (persistTimer.current) clearTimeout(persistTimer.current);
    pendingRef.current = false;
    void library.setItemSlides(
      item.setlist_id,
      item.id,
      matchesLibrary(latestRef.current) ? null : serializeSlidesOverride(latestRef.current),
    )
      .then(() => {
        onChanged();
      })
      .catch((err) => {
        toast.error(`Couldn't save slide edits: ${err instanceof Error ? err.message : err}`);
      });
  }

  // Debounced persist of the current slide list as this item's override.
  useEffect(() => {
    if (!dirtyRef.current) return;
    pendingRef.current = true;
    if (persistTimer.current) clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(flush, PERSIST_DEBOUNCE_MS);
    return () => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slides]);

  // Removing the item takes an unsaved edit with it, so it isn't saved to an
  // item that's gone and Undo puts it back.
  useEffect(() => {
    if (!pendingEdits) return;
    pendingEdits.set(item.id, () => {
      if (!pendingRef.current) return undefined;
      if (persistTimer.current) clearTimeout(persistTimer.current);
      pendingRef.current = false;
      return serializeSlidesOverride(latestRef.current);
    });
    return () => void pendingEdits.delete(item.id);
  }, [pendingEdits, item.id]);

  // Flush a pending save when the editor unmounts (collapse / navigate away).
  useEffect(() => {
    return () => {
      if (pendingRef.current) flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The slides just before the last split, for "Undo split" until the next change.
  const [beforeSplit, setBeforeSplit] = useState<EditableSlide[] | null>(null);

  /** A song's slides back exactly as the library has them (an Undo, say):
   *  no longer an edit for this service. */
  function matchesLibrary(list: EditableSlide[]): boolean {
    if (kind !== "song" || !item.song) return false;
    return serializeSlidesOverride(list) === serializeSlidesOverride(sungSlides(item.song, null));
  }

  /** Every change to the slides goes through here. `record` adds how to take
   * it back to the page's ⌘Z (`undo.ts`); a run of typing in one slide is
   * one change. */
  function mutate(next: EditableSlide[], keepUndo = false, record: boolean | { typing: string } = true) {
    if (record) {
      const typing = typeof record === "object" ? record.typing : null;
      if (typing === null || lastTyped.current !== typing) {
        const before = latestRef.current;
        undo.push(() => {
          mutate(before, false, false);
          setSaid("Undone.");
        });
      }
      lastTyped.current = typing;
    }
    if (!keepUndo) setBeforeSplit(null);
    dirtyRef.current = true;
    setHasOverride(!matchesLibrary(next));
    setSlides(next);
  }

  function selectIndex(idx: number) {
    setLocalSelectedIdx(idx);
    onSelectSlide?.(idx);
    if (editingUid !== null && slides[idx]?.uid !== editingUid) {
      setEditingUid(null);
    }
  }

  // Shift+arrow picks from the keyboard, as Shift-click does: the group grows
  // (or shrinks back) towards the next slide, which becomes the selected one.
  useEffect(() => {
    if (readOnly || activeSelectedIdx === null) return;
    function onKey(ev: KeyboardEvent) {
      if (!ev.shiftKey || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const by = ev.key === "ArrowRight" || ev.key === "ArrowDown" ? 1 : ev.key === "ArrowLeft" || ev.key === "ArrowUp" ? -1 : 0;
      if (by === 0 || isTypingTarget(ev.target)) return;
      const from = activeSelectedIdx!;
      const to = from + by;
      if (to < 0 || to >= slides.length) return;
      ev.preventDefault();
      const next = new Set(picked.size > 0 ? picked : [slides[from]!.uid]);
      const toUid = slides[to]!.uid;
      // Stepping back onto a picked slide gives up the one being left.
      if (next.has(toUid)) next.delete(slides[from]!.uid);
      else next.add(toUid);
      selectIndex(to);
      setPicked(next.size > 1 ? next : new Set());
      setSaid(next.size > 1 ? `${next.size} slides picked.` : "");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The group goes when the selection moves out of it (arrow keys, another
  // song) or on Escape.
  useEffect(() => {
    if (picked.size === 0) return;
    const active = activeSelectedIdx !== null ? slides[activeSelectedIdx]?.uid : undefined;
    if (active === undefined || !picked.has(active)) setPicked(new Set());
  }, [activeSelectedIdx, slides, picked]);
  useEffect(() => {
    if (picked.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPicked(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked]);

  /** A click on a card: Cmd/Ctrl adds or takes it out of the group, Shift
   *  picks everything from the selected slide to it, a plain click just it. */
  const lastClicked = useRef<string | null>(null);
  function pick(idx: number, mods: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) {
    const uid = slides[idx]?.uid;
    if (!uid) return;
    const anchor = activeSelectedIdx !== null ? slides[activeSelectedIdx]?.uid : undefined;
    if ((mods.metaKey || mods.ctrlKey) && anchor !== undefined && !readOnly) {
      const next = new Set(picked);
      if (next.size === 0) next.add(anchor);
      if (next.has(uid) && uid !== anchor) next.delete(uid);
      else next.add(uid);
      setPicked(next.size > 1 ? next : new Set());
      lastClicked.current = uid;
      return;
    }
    if (mods.shiftKey && activeSelectedIdx !== null && !readOnly) {
      // From the last slide clicked, as Finder does, keeping the slides already picked.
      const last = slides.findIndex((sl) => sl.uid === lastClicked.current);
      const from = last >= 0 ? last : activeSelectedIdx;
      const [lo, hi] = [Math.min(from, idx), Math.max(from, idx)];
      const next = new Set(picked.size > 1 ? picked : [slides[activeSelectedIdx]!.uid]);
      for (const sl of slides.slice(lo, hi + 1)) next.add(sl.uid);
      setPicked(next.size > 1 ? next : new Set());
      return;
    }
    setPicked(new Set());
    lastClicked.current = uid;
    selectIndex(idx);
  }

  /** The slides an action on `uid` applies to: the group, when it's in one. */
  function groupFor(uid: string): string[] {
    return picked.size > 1 && picked.has(uid) ? slides.filter((sl) => picked.has(sl.uid)).map((sl) => sl.uid) : [uid];
  }

  /** Move the selected slide one place (Option/Alt + arrow). */
  function moveBy(uid: string, by: number) {
    const idx = slides.findIndex((sl) => sl.uid === uid);
    const to = idx + by;
    if (idx < 0 || to < 0 || to >= slides.length) return;
    // One slide moves: a group picked around it would look as if it moved too.
    setPicked(new Set());
    mutate(arrayMove(slides, idx, to));
    selectIndex(to);
    setSaid(`Slide moved to ${to + 1} of ${slides.length}.`);
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-slide-uid="${uid}"]`)?.scrollIntoView?.({ block: "nearest" });
    });
  }

  function handleEdit(uid: string, lyrics: string) {
    mutate(slides.map((s) => (s.uid === uid ? { ...s, lyrics } : s)), false, { typing: uid });
  }

  function handleDuplicate(uid: string) {
    const group = groupFor(uid);
    if (group.length > 1) {
      // Each picked slide gets its copy straight after it.
      // The copies become the group, with the selection on the selected
      // slide's copy, so the next action (Delete, a move) is on them.
      const copies = new Set<string>();
      const anchor = activeSelectedIdx !== null ? slides[activeSelectedIdx]?.uid : undefined;
      let anchorCopy: string | undefined;
      const next = slides.flatMap((sl) => {
        if (!group.includes(sl.uid)) return [sl];
        const copy = { ...sl, uid: nextUid() };
        copies.add(copy.uid);
        if (sl.uid === anchor) anchorCopy = copy.uid;
        return [sl, copy];
      });
      mutate(next);
      const at = next.findIndex((sl) => sl.uid === (anchorCopy ?? [...copies][0]));
      setLocalSelectedIdx(at);
      onSelectSlide?.(at);
      setPicked(copies);
      setSaid(`${copies.size} slides duplicated.`);
      return;
    }
    const idx = slides.findIndex((s) => s.uid === uid);
    if (idx < 0) return;
    const copy: EditableSlide = { ...slides[idx]!, uid: nextUid() };
    mutate([...slides.slice(0, idx + 1), copy, ...slides.slice(idx + 1)]);
    selectIndex(idx + 1);
  }

  /** Cut the slide in two near its middle; the first half stays selected. */
  function handleSplit(uid: string) {
    const idx = slides.findIndex((s) => s.uid === uid);
    if (idx < 0) return;
    const next = splitAt(
      slides,
      idx,
      (slide, lyrics) => ({ uid: nextUid(), section: { ...slide.section }, lyrics }),
      { midLine: !hasChords },
    );
    if (next === slides) return;
    if (editingUid === uid) setEditingUid(null);
    mutate(next, true);
    setBeforeSplit(slides);
    setLocalSelectedIdx(idx);
    onSelectSlide?.(idx);
  }

  /** A blank slide in the same section straight after `uid`, selected and open for typing. */
  function handleInsertAfter(uid: string) {
    const idx = slides.findIndex((s) => s.uid === uid);
    if (idx < 0) return;
    const added: EditableSlide = { uid: nextUid(), section: { ...slides[idx]!.section }, lyrics: "" };
    mutate([...slides.slice(0, idx + 1), added, ...slides.slice(idx + 1)]);
    setLocalSelectedIdx(idx + 1);
    onSelectSlide?.(idx + 1);
    setEditingUid(added.uid);
  }

  function focusSlide(uid: string) {
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-slide-uid="${uid}"] button[aria-pressed]`)?.focus(),
    );
  }

  function handleDelete(uid: string) {
    const group = new Set(groupFor(uid));
    const removed = slides.map((sl, i) => ({ sl, i })).filter(({ sl }) => group.has(sl.uid));
    if (removed.length === 0) return;
    if (editingUid !== null && group.has(editingUid)) setEditingUid(null);
    const next = slides.filter((s) => !group.has(s.uid));
    // A keyboard user whose slide went keeps their place: on the one after it.
    const focusedUid = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-slide-uid]")?.dataset.slideUid;
    // (or, from the keyboard with nothing focused, on the slide now selected)
    const keepFocus = (focusedUid !== undefined && group.has(focusedUid)) || document.activeElement === document.body;
    mutate(next, false, false);
    setPicked(new Set());
    if (keepFocus && next.length > 0) focusSlide(next[Math.min(removed[0]!.i, next.length - 1)]!.uid);
    const first = removed[0]!.i;
    if (activeSelectedIdx !== null && next.length > 0) {
      const clamped = Math.min(first, next.length - 1);
      setLocalSelectedIdx(clamped);
      onSelectSlide?.(clamped);
    }
    const n = removed.length;
    setSaid(n === 1 ? "Slide deleted." : `${n} slides deleted.`);
    const from = item.song?.title ?? textContent(item)?.title;
    const what = n === 1 ? "a slide" : `${n} slides`;
    // Back where they were, among the slides as they are now. The toast's
    // Undo and ⌘Z are the same entry, whichever comes first.
    let toastId = 0;
    const entry = undo.push(
      () => {
        const now = [...latestRef.current];
        for (const { sl, i } of removed) now.splice(Math.min(i, now.length), 0, sl);
        mutate(now, false, false);
        setSaid(n === 1 ? "Slide put back." : `${n} slides put back.`);
        if (document.activeElement === document.body || document.activeElement?.closest("[data-testid=toast]")) {
          focusSlide(removed[0]!.sl.uid);
        }
      },
      () => toast.dismiss(toastId),
    );
    toastId = toast.show(from ? `Deleted ${what} from ${from}.` : `Deleted ${what}.`, {
      duration: 10_000,
      action: {
        label: "Undo",
        onClick: () => {
          // From the toast, focus would fall to the page: back to the slides.
          runUndo(entry);
        },
      },
    });
    undoToasts.current.add(toastId);
  }

  function handleAdd() {
    // New slide extends the last slide's section (or a generic "other").
    const last = slides[slides.length - 1];
    const section: ParsedSection = last ? last.section : { type: "other", number: 1 };
    const added: EditableSlide = { uid: nextUid(), section, lyrics: "" };
    const nextIdx = slides.length;
    mutate([...slides, added]);
    setLocalSelectedIdx(nextIdx);
    onSelectSlide?.(nextIdx);
    setEditingUid(added.uid);
  }

  // This item's own style for the service, kept here once changed (like the
  // slides, saved without waiting for the setlist to reload).
  const [ownLook, setOwnLook] = useState<string | null>(item.look ?? null);
  const [styling, setStyling] = useState(false);
  const looks = useLooks();
  const look = lookForItem(looks.display, looks.scripture, { kind, look: ownLook });

  async function saveOwnLook(next: DisplayLook | null) {
    const json = next ? JSON.stringify(next) : null;
    setOwnLook(json);
    try {
      await library.setItemLook(item.setlist_id, item.id, json);
      onChanged?.();
    } catch (err) {
      toast.error(`Couldn't save the style: ${err instanceof Error ? err.message : err}`);
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const draggedUid = String(active.id);
    const oldIdx = slides.findIndex((s) => s.uid === active.id);
    const newIdx = slides.findIndex((s) => s.uid === over.id);
    if (oldIdx < 0 || newIdx < 0) return;
    mutate(arrayMove(slides, oldIdx, newIdx));
    selectIndex(newIdx);
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-slide-uid="${draggedUid}"]`)
        ?.scrollIntoView?.({ behavior: scrollBehavior(), block: "nearest" });
    });
  }

  async function handleSaveToLibrary() {
    if (!item.song) return;
    const ok = await confirm({
      title: "Save to library?",
      message: `This overwrites "${item.song.title}" in your library with these ${slides.length} slide${slides.length === 1 ? "" : "s"}, for every service that uses it.`,
      confirmLabel: "Save to library",
    });
    if (!ok) return;
    // Flush any pending debounce first.
    if (persistTimer.current) clearTimeout(persistTimer.current);
    pendingRef.current = false;
    const overrideSlides: OverrideSlide[] = slides.map((s) => ({
      section: s.section,
      lyrics: s.lyrics,
    }));
    try {
      await library.updateSong(item.song.id, {
        title: item.song.title,
        body_text: slidesToBody(overrideSlides),
        ccli: item.song.ccli,
        author: item.song.author,
        copyright: item.song.copyright,
        default_tempo_wps: item.song.default_tempo_wps,
        // Written literally in order, so no section-order indirection.
        slide_order: null,
        // As the service read it: only the words and order go up, and a
        // change another device made meanwhile to the rest stays theirs.
      }, item.song);
      // The library now matches; clear the per-setlist override.
      await library.setItemSlides(item.setlist_id, item.id, null);
      dirtyRef.current = false;
      setHasOverride(false);
      toast.success(`Saved "${item.song.title}" to the library.`);
      onChanged();
    } catch (err) {
      toast.error(`Save to library failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  async function handleReset() {
    const ok = await confirm({
      title: kind === "scripture" ? "Go back to the passage's text?" : "Use the library version?",
      message:
        kind === "scripture"
          ? "Every edit to this passage in this service goes."
          : "Every edit to this song's slides in this service goes. The library song isn't changed.",
      confirmLabel: kind === "scripture" ? "Go back" : "Use library version",
    });
    if (!ok) return;
    setBeforeSplit(null);
    if (persistTimer.current) clearTimeout(persistTimer.current);
    pendingRef.current = false;
    try {
      await library.setItemSlides(item.setlist_id, item.id, null);
      dirtyRef.current = false;
      setHasOverride(false);
      setEditingUid(null);
      setSlides(songSlides(item));
      onChanged();
    } catch (err) {
      toast.error(`Reset failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  async function handleSaveReading() {
    const title = textContent(item)?.title ?? "Text slide";
    try {
      await library.saveReading(title, readingBody(slides.map((s) => s.lyrics)));
      toast.success(`Saved "${title}" to the library.`);
    } catch (err) {
      toast.error(`Save to library failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  async function handleRename(title: string) {
    const next = title.trim();
    if (!next || next === textContent(item)?.title) return;
    try {
      await library.setItemContent(item.setlist_id, item.id, { title: next });
      onChanged();
    } catch (err) {
      toast.error(`Rename failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  /** A corrected reference: the passage starts again from its new verses. */
  async function handleReference(reference: string): Promise<string | null> {
    if (!scripture) return null;
    const checked = checkReference(reference);
    if ("problem" in checked) return checked.problem;
    if (checked.reference === scripture.reference) return null;
    if (persistTimer.current) clearTimeout(persistTimer.current);
    pendingRef.current = false;
    try {
      const next: ScriptureContent = { reference: checked.reference };
      if (scripture.translation) next.translation = scripture.translation;
      await library.setItemContent(item.setlist_id, item.id, next);
      await library.setItemSlides(item.setlist_id, item.id, null);
      dirtyRef.current = false;
      setHasOverride(false);
      onChanged({ refill: true });
    } catch (err) {
      toast.error(`Couldn't change the passage: ${err instanceof Error ? err.message : err}`);
    }
    return null;
  }

  async function handleOwnText(next: ScriptureContent) {
    if (persistTimer.current) clearTimeout(persistTimer.current);
    pendingRef.current = false;
    try {
      await library.setItemContent(item.setlist_id, item.id, next);
      // New text replaces any edits made to the old text.
      await library.setItemSlides(item.setlist_id, item.id, null);
      dirtyRef.current = false;
      setHasOverride(false);
      setOwnTextOpen(false);
      onChanged();
    } catch (err) {
      toast.error(`Couldn't save the text: ${err instanceof Error ? err.message : err}`);
    }
  }

  const slideIds = useMemo(() => slides.map((s) => s.uid), [slides]);
  // The outline row's menu again, on the item's own header: the outline is
  // hidden on a narrow window.
  const headerMenu = useContextMenu(
    () => (
      <>
        {onMoveItem && (
          <>
            <MenuItem icon={<ArrowUp />} disabled={first} onSelect={() => onMoveItem(-1)}>
              Move up
            </MenuItem>
            <MenuItem icon={<ArrowDown />} disabled={last} onSelect={() => onMoveItem(1)}>
              Move down
            </MenuItem>
            <MenuSeparator />
          </>
        )}
        <MenuItem icon={<X />} destructive onSelect={() => onRemoveSong?.()}>
          Remove from service
        </MenuItem>
      </>
    ),
    { disabled: readOnly || !onRemoveSong },
  );

  return (
    <section
      id={`setlist-song-${item.id}`}
      data-song-block-id={item.id}
      className="mb-8 scroll-mt-4"
    >
      {headerMenu.menu}
      <div
        className={cn(
          "group/song mb-2.5 flex flex-wrap items-baseline gap-2 border-b border-border pb-1.5",
          headerMenu.open && "bg-accent/60",
        )}
        onContextMenu={headerMenu.onContextMenu}
      >
        {number !== undefined && (
          <span className="text-sm font-semibold tabular-nums text-muted-foreground">
            {number.toString().padStart(2, "0")}
          </span>
        )}
        {kind === "song" && (
          <>
            <h3 className="text-xl font-bold tracking-tight">
              {item.song?.title ?? "Missing song"}
            </h3>
            {item.song?.author && (
              <span className="text-sm text-muted-foreground">{item.song.author}</span>
            )}
          </>
        )}
        {kind === "scripture" && (
          <>
            <BookOpen className="size-4 self-center text-sky-600 dark:text-sky-400" aria-hidden />
            {readOnly || !scripture || scripture.own_text ? (
              <h3 className="text-xl font-bold tracking-tight">{scripture?.reference ?? "Bible passage"}</h3>
            ) : (
              <ReferenceInput key={scripture.reference} value={scripture.reference} onCommit={handleReference} />
            )}
            {scripture?.abbreviation && !scripture.own_text && (
              <span className="text-sm text-muted-foreground">{scripture.abbreviation}</span>
            )}
            {scripture?.own_text && (
              <span className="text-sm text-muted-foreground">your own text</span>
            )}
          </>
        )}
        {kind === "text" && (
          <>
            <Type className="size-4 self-center text-violet-600 dark:text-violet-400" aria-hidden />
            {readOnly ? (
              <h3 className="text-xl font-bold tracking-tight">{textContent(item)?.title ?? "Text"}</h3>
            ) : (
              <TitleInput
                key={textContent(item)?.title}
                value={textContent(item)?.title ?? ""}
                onCommit={(t) => void handleRename(t)}
              />
            )}
          </>
        )}
        {kind === "song" && onKeyChange && !readOnly ? (
          <ServiceKeyBadge songId={item.song_id} originalKey={chartKey ?? null} serviceKey={item.song_key ?? null} onChange={onKeyChange} />
        ) : (
          (item.song_key ?? chartKey) && (
            <KeyBadge songKey={(item.song_key ?? chartKey)!} className="size-5 self-center text-[10px]" />
          )
        )}

        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5 self-center">
          {!readOnly && beforeSplit && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                mutate(beforeSplit, false, false);
                setBeforeSplit(null);
              }}
              title="Put the slide back as it was before the split"
              className={HEADER_BUTTON}
            >
              <Undo2 className="size-3.5" />
              Undo split
            </Button>
          )}
          {!readOnly && editsShowAsOverride && (
            <>
              <span className="whitespace-nowrap rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                Edited for this service
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleReset}
                title={
                  kind === "scripture"
                    ? "Discard these edits and go back to the passage's text"
                    : "Discard this service's edits and use the library song"
                }
                className={HEADER_BUTTON}
              >
                <RotateCcw className="size-3.5" />
                {kind === "scripture" ? "Use passage text" : "Use library version"}
              </Button>
              {kind === "song" && canEditSongs && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleSaveToLibrary}
                  title="Overwrite the library song with these slides"
                  className={HEADER_BUTTON}
                >
                  <Save className="size-3.5" />
                  Save to library
                </Button>
              )}
            </>
          )}
          {!readOnly && kind === "song" && item.song && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setOrderOpen((o) => !o)}
              title="Type the order to sing it in this service, like V1, C, V2, C"
              aria-expanded={orderOpen}
              className={HEADER_BUTTON}
            >
              <ListOrdered className="size-3.5" />
              Order
            </Button>
          )}
          {!readOnly && kind === "scripture" && scripture && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setOwnTextOpen((o) => !o)}
              title="Paste the passage from the translation your church reads, with its copyright line"
              className={HEADER_BUTTON}
            >
              <Pencil className="size-3.5" />
              {scripture.own_text ? "Change text" : "Use my own text"}
            </Button>
          )}
          {!readOnly && canEditSongs && kind === "text" && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handleSaveReading()}
              title="Keep these slides in the library to add to another service"
              className={HEADER_BUTTON}
            >
              <Save className="size-3.5" />
              Save to library
            </Button>
          )}
          {!waiting && (
            <span className="text-xs text-muted-foreground">
              {slides.length} slide{slides.length === 1 ? "" : "s"}
            </span>
          )}
          {kind === "song" && item.song_id && onEditSong &&
            (openSongLabel === "Edit song" ? (
              <button
                type="button"
                onClick={() => onEditSong(item.song_id!)}
                title={openSongLabel}
                aria-label={openSongLabel}
                className={`${HEADER_ACTION} text-muted-foreground hover:text-foreground`}
              >
                <Pencil className="size-3.5" />
              </button>
            ) : (
              // To read the song (its chords): always in view, labelled.
              <Button variant="ghost" size="sm" onClick={() => onEditSong(item.song_id!)} className={HEADER_BUTTON}>
                <Music className="size-3.5" />
                {openSongLabel}
              </Button>
            ))}
          {!readOnly && itemLooks && (
            <button
              type="button"
              onClick={() => setStyling(true)}
              title={ownLook ? "Its own look in this service" : "Give this a look of its own in this service"}
              aria-label="Style"
              data-own-style={ownLook ? "true" : undefined}
              className={`${HEADER_ACTION} hover:text-foreground ${ownLook ? "text-primary !opacity-100" : "text-muted-foreground"}`}
            >
              <Palette className="size-3.5" />
            </button>
          )}
          {onRemoveSong && !readOnly && (
            <button
              type="button"
              onClick={onRemoveSong}
              title="Remove from service"
              aria-label="Remove from service"
              className={`${HEADER_ACTION} text-muted-foreground hover:text-destructive`}
            >
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {styling && (
        <ItemLookDialog
          onClose={() => setStyling(false)}
          edit={{
            title: `Look for “${item.song?.title ?? "this item"}”`,
            description: "Only in this service. Everything else keeps its look.",
            value: look,
            onChange: (next) => void saveOwnLook(next),
            onUseDefault: parseLook(ownLook)
              ? () => {
                  void saveOwnLook(null);
                  setStyling(false);
                }
              : undefined,
          }}
        />
      )}

      {orderOpen && item.song && (
        <OrderEditor
          body={item.song.body_text}
          songOrder={item.song.slide_order ?? null}
          onSave={(order) => {
            mutate(
              resolveSlideSequence(item.song!.body_text, order).map((s) => ({
                uid: nextUid(),
                section: s.section,
                lyrics: s.lyrics,
              })),
            );
            setOrderOpen(false);
          }}
          onCancel={() => setOrderOpen(false)}
        />
      )}

      {ownTextOpen && scripture && (
        <OwnTextEditor
          content={scripture}
          onSave={(next) => void handleOwnText(next)}
          onCancel={() => setOwnTextOpen(false)}
        />
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={slideIds} strategy={rectSortingStrategy}>
          <div className="slide-grid">
            {slides.map((slide, slideIdx) => (
              <SetlistSlideCard
                key={slide.uid}
                sortableId={slide.uid}
                look={look}
                // Songs label slides with their sections; a passage or text doesn't.
                sectionLabel={kind === "song" ? sectionLabel(slide.section) : ""}
                sectionType={slide.section.type}
                lyrics={slide.lyrics}
                emptyText="Empty slide"
                selected={activeSelectedIdx === slideIdx}
                picked={picked.has(slide.uid)}
                editing={editingUid === slide.uid}
                selectLabel="Select slide"
                positionLabel={`${slideIdx + 1} of ${slides.length}`}
                inGroup={picked.size > 1 && picked.has(slide.uid)}
                onSelect={(mods) => pick(slideIdx, mods)}
                // Right-clicking outside the pick makes it the slide the menu
                // is for, as in Finder: what's highlighted is what's acted on.
                onMenuOpen={() => {
                  if (!picked.has(slide.uid) && activeSelectedIdx !== slideIdx) pick(slideIdx, { metaKey: false, ctrlKey: false, shiftKey: false });
                }}
                onStartEdit={() => {
                  selectIndex(slideIdx);
                  setEditingUid(slide.uid);
                }}
                onStopEdit={() => setEditingUid(null)}
                onChangeLyrics={(lyrics) => handleEdit(slide.uid, lyrics)}
                onInsertAfter={() => handleInsertAfter(slide.uid)}
                onDuplicate={() => handleDuplicate(slide.uid)}
                onSplit={() => handleSplit(slide.uid)}
                splitMidLine={!hasChords}
                onDelete={() => handleDelete(slide.uid)}
                onMove={cardsLocked ? undefined : (by) => moveBy(slide.uid, by)}
                deleteLabel={picked.size > 1 && picked.has(slide.uid) ? `Delete ${picked.size} slides` : "Delete"}
                duplicateLabel={picked.size > 1 && picked.has(slide.uid) ? `Duplicate ${picked.size} slides` : "Duplicate"}
                deleteOnKey
                growWhenSelected
                readOnly={cardsLocked}
                data={{
                  "data-testid": "setlist-slide-card",
                  "data-slide-uid": slide.uid,
                  "data-slide-pos": `${item.id}:${slideIdx}`,
                  "data-selected": activeSelectedIdx === slideIdx ? "true" : undefined,
                }}
              />
            ))}
            {!cardsLocked && (
              <button
                type="button"
                onClick={handleAdd}
                className="relative aspect-video w-full overflow-hidden rounded-md border border-dashed border-border text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
              >
                <span className="absolute inset-0 flex items-center justify-center gap-1.5">
                  <Plus className="size-4" />
                  Add slide
                </span>
              </button>
            )}
          </div>
        </SortableContext>
      </DndContext>
      <div aria-live="polite" className="sr-only">
        {said}
      </div>
    </section>
  );
}

/** A text item's name, edited in place; saved on Enter or leaving the field. */
function TitleInput({ value, onCommit }: { value: string; onCommit: (title: string) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <Input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
      aria-label="Name"
      // Wide enough for the whole name; `ch` runs narrow for bold text, hence the slack.
      style={{ width: `${Math.max(draft.length, 6) + 3}ch` }}
      className="h-8 min-w-0 max-w-md border-transparent bg-transparent px-1 text-xl font-bold tracking-tight shadow-none hover:border-border focus-visible:border-border"
    />
  );
}

/**
 * "Use my own text": the passage pasted from the translation the church
 * reads (one the app can't bundle), and the copyright line that goes with
 * it. Blank lines in the paste become slide breaks; otherwise it is cut to
 * fit, like any passage.
 */
function OwnTextEditor({
  content,
  onSave,
  onCancel,
}: {
  content: ScriptureContent;
  onSave: (next: ScriptureContent) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(content.own_text ?? "");
  const [credit, setCredit] = useState(content.credit ?? "");
  const hasVerses = (content.verses?.length ?? 0) > 0;
  const { own_text: _ownText, credit: _credit, ...bible } = content;
  return (
    <div className="mb-3 space-y-2 rounded-md border border-border bg-muted/30 p-3">
      <Textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`Paste ${content.reference} from your church's Bible. A blank line starts a new slide.`}
        className="min-h-28 text-sm"
      />
      <Input
        value={credit}
        onChange={(e) => setCredit(e.target.value)}
        placeholder="Copyright line, e.g. Scripture taken from the Holy Bible, NIV…"
        className="h-8 text-xs"
      />
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          className="h-7 text-xs"
          disabled={!text.trim()}
          onClick={() =>
            onSave({ ...bible, own_text: text.trim(), ...(credit.trim() ? { credit: credit.trim() } : {}) })
          }
        >
          Use this text
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={onCancel}>
          Cancel
        </Button>
        {content.own_text && hasVerses && (
          <Button size="sm" variant="ghost" className="ml-auto h-7 text-xs" onClick={() => onSave(bible)}>
            Go back to the {content.abbreviation ?? "Bible"} text
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * A passage's reference, corrected in place: checked on Enter or leaving
 * the field, and put back if it isn't a reference.
 */
function ReferenceInput({ value, onCommit }: { value: string; onCommit: (reference: string) => Promise<string | null> }) {
  const [draft, setDraft] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  async function commit() {
    if (!draft.trim() || draft.trim() === value) {
      setDraft(value);
      return;
    }
    const why = await onCommit(draft);
    setProblem(why);
  }
  return (
    <span className="flex min-w-0 flex-col">
      <Input
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setProblem(null);
        }}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(value);
            setProblem(null);
            e.currentTarget.blur();
          }
        }}
        aria-label="Bible reference"
        aria-invalid={problem ? true : undefined}
        style={{ width: `${Math.max(draft.length, 6) + 3}ch` }}
        className="h-8 min-w-0 max-w-md border-transparent bg-transparent px-1 text-xl font-bold tracking-tight shadow-none hover:border-border focus-visible:border-border"
      />
      {problem && (
        <span role="alert" className="px-1 text-xs text-destructive">
          {problem}
        </span>
      )}
    </span>
  );
}

/** "This week we sing V1, C, C, B, C": the song's order for this service only. */
function OrderEditor({
  body,
  songOrder,
  onSave,
  onCancel,
}: {
  body: string;
  songOrder: string | null;
  onSave: (order: string) => void;
  onCancel: () => void;
}) {
  const [order, setOrder] = useState(songOrder ?? "");
  const unknown = order.trim() ? unknownOrderTags(order, body) : [];
  return (
    <form
      className="mb-3 flex max-w-xl flex-col gap-1.5 rounded-md border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (order.trim() && unknown.length === 0) onSave(order.trim());
      }}
    >
      <label className="text-xs font-medium" htmlFor="service-order">
        Order for this service
      </label>
      <div className="flex gap-2">
        <Input
          id="service-order"
          autoFocus
          value={order}
          onChange={(e) => setOrder(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && onCancel()}
          placeholder={songOrder ?? "V1, C, V2, C"}
          autoCapitalize="characters"
          aria-invalid={unknown.length > 0 || undefined}
          className="h-9 [@media(pointer:coarse)]:h-11"
        />
        <Button type="submit" size="sm" disabled={!order.trim() || unknown.length > 0} className="h-9 [@media(pointer:coarse)]:h-11">
          Use
        </Button>
      </div>
      <span className={unknown.length ? "text-xs text-destructive" : "text-xs text-muted-foreground"} role={unknown.length ? "alert" : undefined}>
        {unknown.length ? `Not in the words: ${unknown.join(", ")}` : "Like V1, C, V2, C. The song keeps its own order."}
      </span>
    </form>
  );
}
