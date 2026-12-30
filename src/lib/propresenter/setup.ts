/** What still has to be done before Church Slides and ProPresenter can keep in
 * step, looked at again while someone is doing it, and who may change the
 * slides in the next service. */

import { useEffect, useState } from "react";

import { invoke, isInTauri } from "@/lib/invoke";
import { missingFrom, type Playlist } from "@/lib/propresenter/match";
import type { PresentationItem } from "@/lib/presentation/state";

/** `propresenter_setup` in propresenter.rs. */
export interface Setup {
  /** It's open on this computer. */
  running: boolean;
  /** Enable Network is on. */
  network: boolean;
  /** And it answers there. */
  answering: boolean;
  /** Its slides are on a display that isn't the operator's. */
  projecting: boolean;
  /** There's another display for them to be on. */
  projector: boolean;
}

/** How ProPresenter is set up, or null while that isn't known. Without `all`,
 * only whether it's open, and ProPresenter isn't asked anything. */
export function useProPresenterSetup(everyMs: number, all: boolean): Setup | null {
  const [setup, setSetup] = useState<Setup | null>(null);
  useEffect(() => {
    if (!isInTauri()) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const now = await invoke<Setup | null>("propresenter_setup", { all }).catch(() => null);
      if (over) return;
      setSetup((was) => (JSON.stringify(was) === JSON.stringify(now) ? was : now));
      timer = setTimeout(look, everyMs);
    };
    void look();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [everyMs, all]);
  return setup;
}

/** Reading its playlist reads every song in it: seldom, and not again once all
 * are found. */
const NO_PLAYLIST_MS = 5000;
const MISSING_MS = 15000;

/** The service's songs that aren't in ProPresenter's playlist; "none" while it
 * has no playlist up or selected, null while that isn't known. */
export function useMissingSongs(items: PresentationItem[] | null, answering: boolean): string[] | "none" | null {
  const [missing, setMissing] = useState<string[] | "none" | null>(null);
  useEffect(() => {
    setMissing(null);
    if (!items || !answering) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const list = await invoke<Playlist | null>("propresenter_playlist").catch(() => null);
      if (over) return;
      const songs = items.filter((i) => i.kind === "song");
      const has = list && list.items.length > 0;
      const gone = has ? missingFrom(songs, list).map((i) => i.song.title) : [];
      setMissing(has ? gone : "none");
      if (!has || gone.length > 0) timer = setTimeout(look, has ? MISSING_MS : NO_PLAYLIST_MS);
    };
    void look();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [items, answering]);
  return missing;
}

/** The service whose next start lets our moves move ProPresenter's slides. Not
 * saved, and used up by that start: a choice from last month would surprise a
 * different volunteer. */
let either: string | null = null;

export function chooseEither(setlistId: string, on: boolean): void {
  if (on) either = setlistId;
  else if (either === setlistId) either = null;
}

export const isEither = (setlistId: string): boolean => either === setlistId;

export function takeEither(setlistId: string): boolean {
  const is = either === setlistId;
  if (is) either = null;
  return is;
}
