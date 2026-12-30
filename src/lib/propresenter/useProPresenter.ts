/**
 * Handing the projector to ProPresenter, on the same computer, and taking it
 * back (docs/done/PROPRESENTER_AND_BAND_CHARTS.md).
 *
 * While ProPresenter has it: our slides stay where they are, the arrows and
 * the clicker move ProPresenter's, and the words on its screen say where the
 * band's charts should be. Those need its network setting; the handing over
 * doesn't.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { invoke, isInTauri } from "@/lib/invoke";
import type { PresentationActions } from "@/lib/presentation/hook";
import { setAudienceAside } from "@/lib/presentation/projection";
import { placeOf, type Place } from "@/lib/propresenter/match";
import type { PresentationItem } from "@/lib/presentation/state";

export const PROPRESENTER_STATE_EVENT = "propresenter://state";
export const PROPRESENTER_TEXT_EVENT = "propresenter://text";

/** ProPresenter has nothing on the projector: we stay (projector.rs). */
const NOTHING_BEHIND = "propresenter-not-showing";

export interface ProPresenterApi {
  /** ProPresenter is open on this computer. */
  running: boolean;
  /** It has the projector. */
  showing: boolean;
  /** Its slides can be read and moved (Enable Network is on). */
  connected: boolean;
  /** Where the band is, by the words on ProPresenter's screen. Null: where our
   * own slides are. */
  place: Place | null;
  handOver: () => void;
  takeBack: () => void;
  move: (next: boolean) => void;
  /** A person moved our slides: the band goes by those again. */
  forget: () => void;
}

export function useProPresenter({
  items,
  itemIdx,
  slideIdx,
  onChange,
  onError,
}: {
  items: PresentationItem[];
  itemIdx: number;
  slideIdx: number;
  /** The projector changed hands. */
  onChange: (showing: boolean) => void;
  onError: (message: string) => void;
}): ProPresenterApi {
  const [state, setState] = useState({ running: false, connected: false });
  const [showing, setShowing] = useState(false);
  const [place, setPlace] = useState<{ itemId: string; slideIdx: number } | null>(null);
  const showingRef = useRef(showing);
  const latest = useRef({ items, itemIdx, slideIdx, place, onChange, onError });
  latest.current = { items, itemIdx, slideIdx, place, onChange, onError };

  const swap = useCallback((to: boolean) => {
    if (showingRef.current === to) return;
    showingRef.current = to;
    setShowing(to);
    setPlace(null);
    latest.current.onChange(to);
    setAudienceAside(to).catch((err) => {
      console.error("handing the projector over failed:", err);
      latest.current.onError(
        String(err).includes(NOTHING_BEHIND)
          ? "ProPresenter isn't showing on the projector. Turn on Audience in its Screens menu, then try again."
          : to
            ? "Couldn't hand the projector over."
            : "Couldn't take the projector back.",
      );
      if (to) swapRef.current(false);
    });
  }, []);
  const swapRef = useRef(swap);
  swapRef.current = swap;

  // Asked for once we're listening, or the first answer would be missed.
  const [listening, setListening] = useState(false);
  useEffect(() => {
    if (!listening) return;
    void invoke("propresenter_watch", { on: true, showing }).catch(() => undefined);
  }, [listening, showing]);

  useEffect(() => {
    if (!isInTauri()) return;
    let over = false;
    const stop: (() => void)[] = [];
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      stop.push(
        await listen<{ running: boolean; connected: boolean }>(PROPRESENTER_STATE_EVENT, ({ payload }) => {
          setState(payload);
          // It closed: the room would be left with the computer's desktop.
          if (!payload.running) swapRef.current(false);
        }),
        await listen<string>(PROPRESENTER_TEXT_EVENT, ({ payload }) => {
          if (!showingRef.current) return;
          const { items, itemIdx, slideIdx, place } = latest.current;
          const at = place ? items.findIndex((i) => i.itemId === place.itemId) : -1;
          const here = place && at >= 0 ? { itemIdx: at, slideIdx: place.slideIdx } : { itemIdx, slideIdx };
          const found = placeOf(payload, items, here);
          // Words that aren't a song of ours leave the charts where they are.
          if (found) setPlace({ itemId: items[found.itemIdx]!.itemId, slideIdx: found.slideIdx });
        }),
      );
      if (over) stop.forEach((s) => s());
      else setListening(true);
    });
    return () => {
      over = true;
      setListening(false);
      stop.forEach((s) => s());
      void invoke("propresenter_watch", { on: false, showing: false }).catch(() => undefined);
    };
  }, []);

  const handOver = useCallback(() => swap(true), [swap]);
  const takeBack = useCallback(() => swap(false), [swap]);
  const move = useCallback((next: boolean) => {
    void invoke("propresenter_move", { next }).catch(() => undefined);
  }, []);
  const forget = useCallback(() => setPlace(null), []);

  // By the song's id, as the service can be edited meanwhile.
  const shown = useMemo<Place | null>(() => {
    if (!place) return null;
    const at = items.findIndex((i) => i.itemId === place.itemId);
    const slides = items[at]?.slides.length ?? 0;
    return slides > 0 ? { itemIdx: at, slideIdx: Math.min(place.slideIdx, slides - 1) } : null;
  }, [place, items]);

  return { ...state, showing, place: shown, handOver, takeBack, move, forget };
}

/**
 * What the arrow keys and the clicker do: ours, or, while ProPresenter has the
 * projector, its next and previous slide and nothing else. Moving our own
 * slides, or blanking them, would only be found out on coming back.
 */
export function useKeysFor(ours: PresentationActions, showing: boolean, move: (next: boolean) => void): PresentationActions {
  return useMemo(() => {
    if (!showing) return ours;
    const nothing = () => undefined;
    return {
      ...ours,
      nextSlide: () => move(true),
      prevSlide: () => move(false),
      nextSong: nothing,
      prevSong: nothing,
      jumpTo: nothing,
      toggleBlank: nothing,
    };
  }, [ours, showing, move]);
}
