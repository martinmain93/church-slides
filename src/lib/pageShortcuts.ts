/**
 * Find and New from the keyboard, on whichever page is showing.
 *
 * A page marks its search box with `data-page-search` and its New button
 * with `data-page-new`; Cmd+F on a Mac, Ctrl+F elsewhere (or "/") focuses
 * the first one on screen, and Cmd/Ctrl+N presses the second. Escape in a
 * marked search box leaves it. Desktop only: in a browser those are the
 * browser's own keys, so the web app doesn't mount this.
 */
import { useEffect } from "react";

import { isTypingTarget } from "@/lib/slideKeys";

export interface ShortcutInput {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat?: boolean;
  code?: string;
}

export type PageShortcut = "find" | "new" | null;

/** Cmd on a Mac (where Ctrl+F and Ctrl+N move the cursor in a text field). */
export const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** A shortcut as the desktop app's tooltips show it ("⌘N", "Ctrl+N"); none
 * in a browser, where these keys stay the browser's. */
export function shortcutLabel(key: string): string | undefined {
  const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (!desktop) return undefined;
  return IS_MAC ? `⌘${key}` : `Ctrl+${key}`;
}

/** Which page shortcut a key press is. `typing`: focus is in a text field. */
export function pageShortcut(ev: ShortcutInput, typing: boolean, mac: boolean = IS_MAC): PageShortcut {
  if (ev.repeat) return null;
  const mod = mac ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey;
  if (mod && !ev.shiftKey && !ev.altKey) {
    const k = ev.key.toLowerCase();
    // `code` too, for Cyrillic, Greek or Hebrew layouts, where `key` is the
    // local letter.
    if (k === "f" || ev.code === "KeyF") return "find";
    if (k === "n" || ev.code === "KeyN") return "new";
    return null;
  }
  if (ev.key === "/" && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !typing) return "find";
  return null;
}

/** Panels that cover the page and keep their own keys (Ask). */
const OWN_KEYS = '[data-testid="assistant-panel"]';

/** Something covering the page: a dialog, an open ⋯ menu, a blocking overlay
 * (an import in progress), or Ask filling the window. The page's keys stand down. */
export function pageCovered(root: Document = document): boolean {
  if (root.querySelector('[aria-modal="true"], [role="menu"], [data-blocks-keys]')) return true;
  const ask = root.querySelector<HTMLElement>(OWN_KEYS);
  if (ask && ask.getClientRects().length > 0) {
    const r = ask.getBoundingClientRect();
    if (r.width >= (root.defaultView?.innerWidth ?? Infinity) * 0.9) return true;
  }
  return false;
}

/** Ask, open beside the page on a wide window, hides what's under it. */
function underAsk(el: HTMLElement, root: Document): boolean {
  const ask = root.querySelector<HTMLElement>(OWN_KEYS);
  if (!ask || ask.getClientRects().length === 0) return false;
  const a = ask.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  if (a.width === 0 || r.width === 0) return false;
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  return cx >= a.left && cx <= a.right && cy >= a.top && cy <= a.bottom;
}

/** The first marked element that's on screen; none while the page is covered. */
export function onScreen(selector: string, root: Document = document): HTMLElement | null {
  if (pageCovered(root)) return null;
  for (const el of root.querySelectorAll<HTMLElement>(selector)) {
    if (el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled && !underAsk(el, root)) return el;
  }
  return null;
}

export function pageFind(): boolean {
  const box = onScreen("[data-page-search]");
  if (box) {
    box.focus();
    if (box instanceof HTMLInputElement) box.select();
    return true;
  }
  // A search folded away (the service page on a narrow window): open it,
  // then focus its box once it's drawn.
  const opener = onScreen("[data-page-search-opener]");
  if (!opener) return false;
  opener.click();
  requestAnimationFrame(() => {
    const opened = onScreen("[data-page-search]");
    opened?.focus();
  });
  return true;
}

export function usePageShortcuts(): void {
  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      if (ev.key === "Escape" && target?.matches("[data-page-search]")) {
        target.blur();
        return;
      }
      if (target?.closest(OWN_KEYS)) return;
      const which = pageShortcut(ev, isTypingTarget(ev.target));
      if (!which) return;
      if (which === "find") {
        // Cmd/Ctrl+F is ours even with no search here: on Windows the webview
        // would open its own find bar (over a service's words, too).
        if (pageFind() || ev.metaKey || ev.ctrlKey) ev.preventDefault();
        return;
      }
      const el = onScreen("[data-page-new]");
      if (!el) return;
      ev.preventDefault();
      el.click();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
