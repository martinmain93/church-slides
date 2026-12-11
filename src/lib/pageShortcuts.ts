/**
 * Find and New from the keyboard, on whichever page is showing.
 *
 * A page marks its search box with `data-page-search` and its New button
 * with `data-page-new`; Cmd/Ctrl+F (or "/") focuses the first one on screen
 * and Cmd/Ctrl+N presses the second. Desktop only: in a browser those are
 * the browser's own keys, so the web app doesn't mount this.
 */
import { useEffect } from "react";

export interface ShortcutInput {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export type PageShortcut = "find" | "new" | null;

/** Which page shortcut a key press is. `typing`: focus is in a text field. */
export function pageShortcut(ev: ShortcutInput, typing: boolean): PageShortcut {
  const mod = ev.metaKey || ev.ctrlKey;
  if (mod && !ev.shiftKey && !ev.altKey) {
    const k = ev.key.toLowerCase();
    if (k === "f") return "find";
    if (k === "n") return "new";
    return null;
  }
  if (ev.key === "/" && !mod && !ev.altKey && !typing) return "find";
  return null;
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  );
}

/** The first marked element that's on screen; none while a dialog is open. */
export function onScreen(selector: string, root: ParentNode = document): HTMLElement | null {
  if (root.querySelector('[aria-modal="true"]')) return null;
  for (const el of root.querySelectorAll<HTMLElement>(selector)) {
    if (el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled) return el;
  }
  return null;
}

export function usePageShortcuts(): void {
  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
      const which = pageShortcut(ev, isTyping(ev.target));
      if (!which) return;
      const el = onScreen(which === "find" ? "[data-page-search]" : "[data-page-new]");
      if (!el) return;
      ev.preventDefault();
      if (which === "find") {
        el.focus();
        if (el instanceof HTMLInputElement) el.select();
      } else {
        el.click();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
