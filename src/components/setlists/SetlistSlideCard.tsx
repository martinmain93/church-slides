/**
 * One slide in a setlist's grid — the same card before the service (select
 * and edit) and during it (click to put it on screen).
 *
 * A 16:9 thumbnail in the display's theme with its section label. Drag the
 * card itself to reorder (a click still selects: the drag needs a few pixels
 * of movement). Hovering shows edit and ⋯ in the corner; insert, duplicate
 * and delete live in the ⋯ menu (the same list on a right click), so a click meant to
 * put a slide on screen mid-service can't land on Delete. A double click or
 * Enter on the selected card edits the words in place; Escape or clicking
 * away finishes. Where `deleteOnKey` is set, Delete or Backspace on the
 * selected card deletes it, and Option/Alt + an arrow moves it.
 */

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Copy, MoreHorizontal, Pencil, Plus, Scissors, Trash2 } from "lucide-react";

import { stageThumbnailStyle } from "@/components/presentation/StageSurface";
import { MenuItem, useContextMenu } from "@/components/ui/Menu";
import { Textarea, growToFit } from "@/components/ui/textarea";
import { type DisplayLook } from "@/lib/look";
import { isOtherControl, isTypingTarget } from "@/lib/slideKeys";
import { cn } from "@/lib/utils";
import { canSplit, isCrowded, offerSplit } from "@/lib/slideSplit";
import { MiniSlide, useMiniStage } from "@/components/presentation/MiniSlide";

const ACTION =
  "flex size-6 [@media(pointer:coarse)]:size-10 items-center justify-center rounded-md border border-white/15 bg-zinc-900/90 text-zinc-100 shadow-sm outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-white/40";

interface Props {
  /** The drag-and-drop id. */
  sortableId: string;
  look: DisplayLook;
  /** Empty for a passage or text item, which has no sections. */
  sectionLabel: string;
  lyrics: string;
  /** Shown in place of empty words. */
  emptyText: string;
  selected: boolean;
  /** Also picked, with Cmd/Ctrl- or Shift-click: shown selected, but the keys
   *  belong to the selected card. */
  picked?: boolean;
  /** Border and ring when not selected (the AI's suggestion glow live). */
  idleClassName?: string;
  editing: boolean;
  /** "Select slide" before the service; "Go to slide" during it. */
  selectLabel: string;
  /** Where it is, for a screen reader ("3 of 12"). */
  positionLabel?: string;
  /** One of several picked slides: the menu offers only what acts on all. */
  inGroup?: boolean;
  /** The click's modifier keys, for picking several slides. */
  onSelect: (mods: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => void;
  onStartEdit: () => void;
  /** Editing finished; `lyrics` is what the box held. */
  onStopEdit: (lyrics: string) => void;
  /** Every keystroke, for a view that saves as it goes. */
  onChangeLyrics?: (lyrics: string) => void;
  /** Add an empty slide straight after this one and start typing in it. */
  onInsertAfter: () => void;
  onDuplicate: () => void;
  /** Cut the slide in two near its middle; without it there's no split button. */
  onSplit?: () => void;
  /** Whether a split may cut one long line (not in a song with chords). */
  splitMidLine?: boolean;
  onDelete: () => void;
  /** The card grows while its words are being typed (prep, not the live grid). */
  growWhenSelected?: boolean;
  /** `data-*` attributes and the test id, which differ between the views. */
  data: Record<string, string | undefined>;
  /** "Delete" before the service, "Remove" during it. */
  deleteLabel?: string;
  /** On the live operator view: the arrows keep driving the service. */
  live?: boolean;
  /** Its right-click menu is opening. */
  onMenuOpen?: () => void;
  /** "Duplicate", or "Duplicate 3 slides" for a group. */
  duplicateLabel?: string;
  /** Option/Alt + an arrow on the selected card moves it one place (prep). */
  onMove?: (by: -1 | 1) => void;
  /** Delete or Backspace on the selected card deletes it (prep only, not live). */
  deleteOnKey?: boolean;
  /** Only to look at: no editing, menu or dragging (a team member who can't change the service). */
  readOnly?: boolean;
}

export function SetlistSlideCard({
  sortableId,
  look,
  sectionLabel,
  lyrics,
  emptyText,
  selected,
  picked = false,
  // Hover is grey: yellow means picked, the slide an action applies to.
  idleClassName = "border-border hover:border-foreground/40 hover:ring-1 hover:ring-foreground/25",
  editing,
  selectLabel,
  positionLabel,
  inGroup = false,
  onSelect,
  onStartEdit,
  onStopEdit,
  onChangeLyrics,
  onInsertAfter,
  onDuplicate,
  onSplit,
  splitMidLine = true,
  onDelete,
  growWhenSelected = false,
  data,
  deleteLabel = "Delete",
  live = false,
  onMenuOpen,
  duplicateLabel = "Duplicate",
  onMove,
  deleteOnKey = false,
  readOnly = false,
}: Props) {
  // A true-scale 16:9 picture of the screen; only the box being typed in grows.
  const expanded = growWhenSelected && editing;
  const mini = useMiniStage(look);
  const [overflows, setOverflows] = useState(false);
  const splitOffered =
    !!onSplit && (offerSplit(lyrics, { midLine: splitMidLine }) || (overflows && canSplit(lyrics, { midLine: splitMidLine })));
  // One list for the ⋯ button and a right click.
  const menu = useContextMenu(
    () => (
      <>
        {!inGroup && (
          <>
            <MenuItem icon={<Pencil />} onSelect={onStartEdit} shortcut="Enter">
              Edit text
            </MenuItem>
            {splitOffered && (
              <MenuItem icon={<Scissors />} onSelect={() => onSplit?.()}>
                Split in two
              </MenuItem>
            )}
            <MenuItem icon={<Plus />} onSelect={onInsertAfter}>
              Insert slide
            </MenuItem>
          </>
        )}
        <MenuItem icon={<Copy />} onSelect={onDuplicate}>
          {duplicateLabel}
        </MenuItem>
        <MenuItem icon={<Trash2 />} destructive onSelect={onDelete} shortcut={deleteOnKey ? "Delete" : undefined}>
          {deleteLabel}
        </MenuItem>
      </>
    ),
    { disabled: readOnly || editing, live },
  );
  // The whole card is the drag handle — except while typing in it, where a
  // drag selects text.
  const root = useRef<HTMLElement | null>(null);
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableId,
    disabled: editing || readOnly,
  });
  const dndTransform = CSS.Transform.toString(transform);
  const style: CSSProperties = {
    ...(dndTransform ? { transform: dndTransform } : {}),
    ...(transition ? { transition } : {}),
    opacity: isDragging ? 0.6 : 1,
  };

  useEffect(() => {
    if (!selected || editing || readOnly) return;
    function onKeyDown(ev: KeyboardEvent) {
      if (ev.key !== "Enter" || ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
      if (isTypingTarget(ev.target) || isOtherControl(ev.target, root.current)) return;
      ev.preventDefault();
      onStartEdit();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, editing, readOnly, onStartEdit]);

  useEffect(() => {
    if (!deleteOnKey || !selected || editing || readOnly) return;
    function onKeyDown(ev: KeyboardEvent) {
      if (ev.key !== "Delete" && ev.key !== "Backspace") return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
      if (isTypingTarget(ev.target) || isOtherControl(ev.target, root.current)) return;
      ev.preventDefault();
      menu.close();
      onDelete();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteOnKey, selected, editing, readOnly, onDelete, menu]);

  useEffect(() => {
    if (!onMove || !selected || editing || readOnly) return;
    function onKeyDown(ev: KeyboardEvent) {
      if (!ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
      const by = ev.key === "ArrowLeft" || ev.key === "ArrowUp" ? -1 : ev.key === "ArrowRight" || ev.key === "ArrowDown" ? 1 : 0;
      if (by === 0) return;
      if (isTypingTarget(ev.target) || isOtherControl(ev.target, root.current)) return;
      ev.preventDefault();
      onMove?.(by);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onMove, selected, editing, readOnly]);

  return (
    // The outer box moves when dragged and holds the menu; the inner one is
    // the clipped 16:9 picture, so the menu can hang outside it.
    <div
      ref={(el) => {
        root.current = el;
        setNodeRef(el);
      }}
      style={style}
      {...data}
      {...(editing || readOnly ? {} : listeners)}
      onContextMenu={
        readOnly
          ? undefined
          : (e) => {
              onMenuOpen?.();
              menu.onContextMenu(e);
            }
      }
      className="group relative w-full scroll-mt-12 scroll-mb-4"
    >
      {/* Above the picture, not on it: a slide of four lines fills the picture. */}
      {sectionLabel && (
        <div className={`mb-1 truncate text-xs first-letter:uppercase text-muted-foreground`}>{sectionLabel}</div>
      )}
      <div
        style={stageThumbnailStyle(look)}
        data-expanded={expanded ? "true" : undefined}
        className={`relative ${expanded ? "grid grid-cols-1" : "aspect-video"} w-full overflow-hidden rounded-md border shadow-xs transition-[border-color,box-shadow] duration-250 ease-out ${
          selected || picked
            ? "border-primary ring-2 ring-primary"
            : // The card a right-click menu acts on, while it's open.
              menu.open
              ? "border-primary/70 ring-2 ring-primary/50"
              : idleClassName
        }`}
      >
        {expanded && <div aria-hidden className="col-start-1 row-start-1 aspect-video w-full" />}

        {editing ? (
          <div
            className={`${expanded ? "relative col-start-1 row-start-1 pb-7" : "absolute inset-0 pb-3"} flex items-center justify-center px-3 pt-3`}
          >
            <div ref={mini.ref} style={mini.container} className={expanded ? "w-full" : "h-full w-full"}>
            <Textarea
              autoFocus
              ref={expanded ? growToFit : undefined}
              defaultValue={lyrics}
              onChange={(e) => {
                onChangeLyrics?.(e.target.value);
                if (expanded) growToFit(e.target);
              }}
              onBlur={(e) => onStopEdit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.blur();
                }
              }}
              className={`${expanded ? "min-h-0" : "h-full"} w-full resize-none rounded-sm border-none bg-transparent p-0 text-center font-bold leading-tight focus-visible:ring-0`}
              // The same size as the card shows it: editing doesn't jump.
              style={mini.edit}
            />
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              // Off the card (the arrows drive the grid) and out of any search box,
              // so Cmd/Ctrl+Z and Delete act on the slides. WebKit leaves the
              // cursor where it was on a click.
              (document.activeElement as HTMLElement | null)?.blur?.();
              e.currentTarget.blur();
              onSelect({ metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey });
            }}
            onFocus={(e) => {
              // Tabbing onto a slide in prep selects it, so Delete, Enter and the
              // menu key act on the slide that has focus. Never live: there,
              // selecting a slide puts it on the screen.
              if (live || selected || picked || readOnly) return;
              if (e.currentTarget.matches?.(":focus-visible")) onSelect({ metaKey: false, ctrlKey: false, shiftKey: false });
            }}
            onDoubleClick={readOnly ? undefined : onStartEdit}
            // Each card its own name ("Verse 2, slide 2 of 8"), not twenty "Select slide"s.
            aria-label={positionLabel ? `${sectionLabel ? `${sectionLabel}, ` : ""}slide ${positionLabel}` : selectLabel}
            aria-description={positionLabel ? undefined : sectionLabel || undefined}
            aria-pressed={selected || picked}
            className="absolute inset-0 cursor-pointer overflow-hidden text-center"
          >
            <MiniSlide lyrics={lyrics} look={look} empty={emptyText} onOverflow={setOverflows} />
          </button>
        )}

        {!editing && !readOnly && (
          <div
            // Hidden, the buttons take no taps: one stray tap mustn't open a menu or edit.
            className={`absolute right-1.5 top-1.5 z-30 flex items-center gap-1 [@media(pointer:coarse)]:bottom-0.5 [@media(pointer:coarse)]:right-0.5 [@media(pointer:coarse)]:top-auto transition-[opacity,visibility] duration-200 ease-out group-focus-within:visible group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:visible [@media(hover:hover)]:group-hover:opacity-100 ${
              selected ? "visible opacity-100" : "invisible opacity-0"
            }`}
          >
            {/* On touch the buttons are big and would cover the words: one, in the
                bottom corner, whose menu has the rest. */}
            <ActionButton label="Edit slide text" className="[@media(pointer:coarse)]:hidden hover:border-white/40 hover:bg-zinc-700" onClick={onStartEdit}>
              <Pencil className="size-3.5" />
            </ActionButton>
            {splitOffered && (
              <ActionButton
                label="Split slide in two"
                className={cn("[@media(pointer:coarse)]:hidden",
                  overflows || isCrowded(lyrics)
                    ? "border-amber-400/70 text-amber-300 hover:border-amber-400 hover:bg-amber-500 hover:text-zinc-950"
                    : "hover:border-white/40 hover:bg-zinc-700",
                )}
                onClick={onSplit}
              >
                <Scissors className="size-3.5" />
              </ActionButton>
            )}
            <ActionButton label="More slide actions" className="hover:border-white/40 hover:bg-zinc-700" onClick={menu.openBelow}>
              <MoreHorizontal className="size-3.5" />
            </ActionButton>
          </div>
        )}
      </div>

      {menu.menu}
    </div>
  );
}

function ActionButton({
  label,
  className,
  onClick,
  children,
}: {
  label: string;
  className: string;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      aria-label={label}
      title={label}
      className={cn(ACTION, className)}
    >
      {children}
    </button>
  );
}
