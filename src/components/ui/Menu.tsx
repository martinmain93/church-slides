/**
 * A small dropdown menu: the "⋯" that keeps the less-used controls of a
 * screen one click away instead of in its header, and the arrow on the side
 * of a split button. `useContextMenu` opens the same panel at the pointer, for
 * a right click (or a long press on a touch screen), so a row's "⋯" and its
 * right-click menu can be one list.
 *
 * Closes on outside click, on Escape, on Tab and when an item is chosen.
 * Escape is caught before the presentation keymap sees it — in a service,
 * Escape would otherwise end the service. Opened from the keyboard, focus
 * goes to the first item, the arrows move between items, and focus goes back
 * to where it was when the menu closes. Opened with the mouse, focus is left
 * alone: a focused button would swallow the arrow keys and space bar a
 * service is driven with.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const CloseContext = createContext<() => void>(() => undefined);

const PANEL =
  "z-50 min-w-[14rem] rounded-lg border border-border bg-background p-1 text-sm text-foreground shadow-xl";

function menuItems(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>('[role^="menuitem"]')].filter(
    (el) => !(el as HTMLButtonElement).disabled,
  );
}

/** Arrow keys, Home and End between a menu's items; Tab closes it. */
function onPanelKeyDown(e: ReactKeyboardEvent<HTMLElement>, close: () => void) {
  if (e.key === "Tab") {
    close();
    return;
  }
  const items = menuItems(e.currentTarget);
  if (items.length === 0) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  let next: number | null = null;
  if (e.key === "ArrowDown") next = at < 0 ? 0 : (at + 1) % items.length;
  else if (e.key === "ArrowUp") next = at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = items.length - 1;
  if (next === null) return;
  e.preventDefault();
  e.stopPropagation();
  items[next]!.focus();
}

/** Outside clicks and Escape close an open panel. */
function useDismiss(open: boolean, inside: () => (HTMLElement | null)[], close: (byKey: boolean) => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!inside().some((el) => el?.contains(e.target as Node))) close(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      close(true);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, inside, close]);
}

export function Menu({
  children,
  trigger,
  align = "right",
  placement = "below",
  label = "More",
  className,
  panelClassName,
}: {
  children: ReactNode;
  /** A custom trigger; defaults to a "⋯" icon button. `toggle` takes the
   *  click, so a menu opened with the keyboard can take focus. */
  trigger?: (toggle: (e?: { detail?: number }) => void, open: boolean) => ReactNode;
  /** Which edge of the trigger the panel lines up with. */
  align?: "left" | "right";
  placement?: "below" | "above";
  /** Accessible name and tooltip of the default trigger. */
  label?: string;
  className?: string;
  panelClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  /** Opened from the keyboard: focus moves in, and back out on close. */
  const byKey = useRef(false);
  const returnTo = useRef<HTMLElement | null>(null);

  const close = useCallback((viaKey = false) => {
    setOpen(false);
    const back = returnTo.current;
    returnTo.current = null;
    if ((byKey.current || viaKey) && back?.isConnected) back.focus();
  }, []);
  const inside = useCallback(() => [ref.current], []);
  useDismiss(open, inside, close);

  useLayoutEffect(() => {
    if (open && byKey.current && panel.current) menuItems(panel.current)[0]?.focus();
  }, [open]);

  const toggle = (e?: { detail?: number }) => {
    if (open) {
      close();
      return;
    }
    byKey.current = e?.detail === 0;
    returnTo.current = document.activeElement as HTMLElement | null;
    setOpen(true);
  };

  return (
    <div className={cn("relative", className)} ref={ref}>
      {trigger ? (
        trigger(toggle, open)
      ) : (
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 [@media(pointer:coarse)]:size-11"
          onClick={(e) => toggle(e)}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          title={label}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      )}
      {open && (
        <div
          ref={panel}
          role="menu"
          onKeyDown={(e) => onPanelKeyDown(e, () => close())}
          className={cn(
            "absolute",
            PANEL,
            placement === "above" ? "bottom-full mb-1" : "top-full mt-1",
            align === "right" ? "right-0" : "left-0",
            panelClassName,
          )}
        >
          <CloseContext.Provider value={() => close()}>{children}</CloseContext.Provider>
        </div>
      )}
    </div>
  );
}

/**
 * A right-click menu: spread `onContextMenu` on the row and render `menu`
 * anywhere inside it. The panel opens at the pointer (kept on screen), or
 * under the row when opened from the keyboard (the menu key, Shift+F10).
 *
 *   const ctx = useContextMenu(() => <><MenuItem …/></>);
 *   <li onContextMenu={ctx.onContextMenu}>…{ctx.menu}</li>
 */
// Shift+F10 opens the focused thing's menu where the browser doesn't
// (Safari, the Mac app): it fires the same contextmenu event the menu key does.
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => {
    if (e.key !== "F10" || !e.shiftKey || e.defaultPrevented) return;
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || el === document.body) return;
    if (el.closest("input, textarea, [contenteditable='true']")) return;
    e.preventDefault();
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }));
  });
}

/** `live`: on the operator view, where the arrow keys drive the service, an
 *  arrow closes a mouse-opened menu and moves the service as it always does. */
export function useContextMenu(items: () => ReactNode, { disabled = false, live = false } = {}) {
  const [at, setAt] = useState<{ x: number; y: number; byKey: boolean } | null>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const openedByKey = useRef(false);

  const close = useCallback((viaKey = false) => {
    setAt(null);
    const back = returnTo.current;
    returnTo.current = null;
    if ((openedByKey.current || viaKey) && back?.isConnected) back.focus();
  }, []);

  const onContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      if (disabled) return;
      // A right click in a text field keeps the system's Cut / Copy / Paste.
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, [contenteditable='true']")) return;
      e.preventDefault();
      e.stopPropagation();
      // The menu key and Shift+F10 fire this with no pointer position (or,
      // in Chromium, as a pointer event with no pointer type).
      const native = e.nativeEvent as MouseEvent & { pointerType?: string };
      const byKey = (e.clientX === 0 && e.clientY === 0) || native.pointerType === "";
      openedByKey.current = byKey;
      returnTo.current = (document.activeElement as HTMLElement | null) ?? e.currentTarget;
      if (byKey) {
        const r = e.currentTarget.getBoundingClientRect();
        setAt({ x: r.left + 8, y: r.bottom, byKey });
      } else {
        setAt({ x: e.clientX, y: e.clientY, byKey });
      }
    },
    [disabled],
  );

  /** Open under a button (a "⋯" that shows the same list): pass its click. */
  const openBelow = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      if (disabled) return;
      const byKey = e.detail === 0;
      openedByKey.current = byKey;
      returnTo.current = e.currentTarget;
      const r = e.currentTarget.getBoundingClientRect();
      setAt({ x: r.left, y: r.bottom + 4, byKey });
    },
    [disabled],
  );

  const menu = at ? <ContextMenuPanel at={at} close={close} live={live}>{items()}</ContextMenuPanel> : null;
  return { onContextMenu, openBelow, menu, open: at !== null, close: () => close() };
}

function ContextMenuPanel({
  at,
  close,
  live,
  children,
}: {
  at: { x: number; y: number; byKey: boolean };
  close: (byKey?: boolean) => void;
  live: boolean;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  const inside = useCallback(() => [panel.current], []);
  useDismiss(true, inside, close);

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    // Keep the whole panel on screen: flip left or up near an edge.
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = at.x + r.width > vw - 4 ? Math.max(4, at.x - r.width) : at.x;
    const top = at.y + r.height > vh - 4 ? Math.max(4, at.y - r.height) : at.y;
    setPos({ left, top });
    if (at.byKey) menuItems(el)[0]?.focus();
  }, [at]);

  useEffect(() => {
    // Opened with the mouse, the arrow keys still go into the menu (as a
    // system menu does), not to the list behind it.
    const onKey = (e: KeyboardEvent) => {
      const el = panel.current;
      if (!el || el.contains(document.activeElement)) return;
      // Delete and Enter would act on the selected thing, which may not be
      // the one this menu is for: the menu takes them, and closes.
      if (e.key === "Delete" || e.key === "Backspace" || e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (live && e.key.startsWith("Arrow")) {
        close();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
      e.preventDefault();
      e.stopPropagation();
      const items = menuItems(el);
      (e.key === "ArrowUp" || e.key === "End" ? items[items.length - 1] : items[0])?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [live, close]);

  useEffect(() => {
    // Scrolling or resizing moves what the menu was opened on.
    const gone = () => close();
    window.addEventListener("resize", gone);
    window.addEventListener("blur", gone);
    // Not the scroll that opening it may set off (focus, a smooth scroll ending).
    const since = Date.now();
    const scrolled = (e: Event) => {
      if (Date.now() - since > 250 && !panel.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("scroll", scrolled, true);
    return () => {
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", gone);
      window.removeEventListener("blur", gone);
    };
  }, [close]);

  return createPortal(
    <div
      ref={panel}
      role="menu"
      data-context-menu=""
      style={{ position: "fixed", left: pos.left, top: pos.top }}
      onKeyDown={(e) => onPanelKeyDown(e, () => close())}
      // Clicks inside don't reach the row underneath (a row that opens on
      // click, a card that drags): portals pass events up the React tree.
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className={PANEL}
    >
      <CloseContext.Provider value={() => close()}>{children}</CloseContext.Provider>
    </div>,
    document.body,
  );
}

export function MenuItem({
  icon,
  children,
  hint,
  onSelect,
  destructive,
  disabled,
  checked,
  shortcut,
}: {
  icon?: ReactNode;
  children: ReactNode;
  /** A second, quieter line under the label. */
  hint?: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /** Renders as a radio item when set. */
  checked?: boolean;
  /** The key that does the same, shown on the right ("Delete", "⌘D"). */
  shortcut?: string;
}) {
  const close = useContext(CloseContext);
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      aria-keyshortcuts={shortcut}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        // Opened with the mouse, hand focus back: a focused button would
        // swallow the arrow keys and space bar a service is driven with.
        // From the keyboard, close() puts focus back where it was.
        if (e.detail !== 0) e.currentTarget.blur();
        close();
        onSelect();
      }}
      className={cn(
        "flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50",
        destructive && "text-destructive hover:bg-red-500/10 focus-visible:bg-red-500/10 dark:text-red-400",
        checked && "bg-accent/60",
      )}
    >
      {icon && <span className="mt-0.5 shrink-0 text-muted-foreground [&_svg]:size-4">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block">{children}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      {shortcut && <span className="mt-0.5 shrink-0 text-xs text-muted-foreground">{shortcut}</span>}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-border" role="separator" />;
}
