/**
 * Slides or scrolling. Slides until someone chooses otherwise; the last
 * choice belongs to the open library, like the display look, and is kept with
 * it (`displayLook.ts`, which also saves it). This window's copy is live: the
 * operator can flip it mid-service and the stage follows without a remount.
 */

import { useEffect, useState } from "react";

import type { DisplayPref } from "@/lib/presentation/flow";

const STORAGE_KEY = "auto-presenter.display-pref";
const DEFAULT_PREF: DisplayPref = "slide";

const listeners = new Set<(pref: DisplayPref) => void>();

export function loadDisplayPref(): DisplayPref {
  if (typeof localStorage === "undefined") return DEFAULT_PREF;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return asDisplayPref(raw);
  } catch {
    return DEFAULT_PREF;
  }
}

export function asDisplayPref(raw: unknown): DisplayPref {
  return raw === "auto" || raw === "slide" || raw === "continuous" ? raw : DEFAULT_PREF;
}

/** This window's copy only: `saveDisplayPref` (displayLook.ts) keeps a choice. */
export function cacheDisplayPref(pref: DisplayPref): void {
  try {
    localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // Non-critical — the in-memory listeners below still switch this session.
  }
  for (const fn of listeners) fn(pref);
}

export function useDisplayPref(): DisplayPref {
  const [pref, setPref] = useState<DisplayPref>(loadDisplayPref);
  useEffect(() => {
    listeners.add(setPref);
    return () => {
      listeners.delete(setPref);
    };
  }, []);
  return pref;
}
