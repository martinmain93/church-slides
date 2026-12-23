/**
 * The Mac menu bar's own items (`src-tauri/src/app_menu.rs`): New Service,
 * New Song, Find, Settings and Help, each doing what its button or key does.
 * During a live service only Help does anything, in the browser: a service
 * never changes page.
 */

import { useEffect, useRef } from "react";

import { pageFind } from "@/lib/pageShortcuts";

export type AppMenuItem = "new-service" | "new-song" | "find" | "settings" | "help";

export function useAppMenu(handle: (item: AppMenuItem) => void): void {
  const latest = useRef(handle);
  latest.current = handle;
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let stop: (() => void) | null = null;
    let gone = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) => listen<string>("app-menu", (e) => latest.current(e.payload as AppMenuItem)))
      .then((unlisten) => {
        if (gone) unlisten();
        else stop = unlisten;
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      stop?.();
    };
  }, []);
}

/** Find from the menu: the page's search, as Cmd+F. */
/** False when this page has no search to go to. */
export function menuFind(): boolean {
  return pageFind();
}
