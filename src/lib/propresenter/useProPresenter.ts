/**
 * ProPresenter on the same computer: handing it the projector and taking it
 * back, and keeping the two on the same slide
 * (docs/done/PROPRESENTER_AND_BAND_CHARTS.md).
 *
 * They keep in step while ProPresenter is on one of the service's songs,
 * whichever has the projector and whoever moves: a person in either, the
 * clicker, the leader, the AI. On anything else (a notice, the sermon, a
 * cleared screen) ProPresenter is left alone, and our slides stay put.
 *
 * That needs its network setting; handing the projector over doesn't.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { invoke, isInTauri } from "@/lib/invoke";
import type { PresentationActions } from "@/lib/presentation/hook";
import { setAudienceAside } from "@/lib/presentation/projection";
import { cueOf, placeOf, sameWords, type Playlist } from "@/lib/propresenter/match";
import type { PresentationItem } from "@/lib/presentation/state";

export const PROPRESENTER_STATE_EVENT = "propresenter://state";
export const PROPRESENTER_TEXT_EVENT = "propresenter://text";

/** ProPresenter has nothing on the projector: we stay (projector.rs). */
const NOTHING_BEHIND = "propresenter-not-showing";
/** How long a slide we sent it to may take to be reported back. */
const ECHO_MS = 2000;

export interface ProPresenterApi {
  /** ProPresenter is open on this computer. */
  running: boolean;
  /** It has the projector. */
  showing: boolean;
  /** Its slides can be read and moved (Enable Network is on). */
  connected: boolean;
  /** It's on one of our songs, so moving our slides moves its. */
  linked: boolean;
  handOver: () => void;
  takeBack: () => void;
  move: (next: boolean) => void;
}

export function useProPresenter({
  items,
  itemIdx,
  slideIdx,
  jumpTo,
  onChange,
  onError,
}: {
  items: PresentationItem[];
  itemIdx: number;
  slideIdx: number;
  /** Someone moved ProPresenter's slide: ours goes along. */
  jumpTo: (itemIdx: number, slideIdx: number) => void;
  /** The projector changed hands. */
  onChange: (showing: boolean) => void;
  onError: (message: string) => void;
}): ProPresenterApi {
  const [state, setState] = useState({ running: false, connected: false });
  const [showing, setShowing] = useState(false);
  const showingRef = useRef(showing);
  const [linked, setLinkedState] = useState(false);
  const linkedRef = useRef(false);
  const setLinked = useCallback((to: boolean) => {
    linkedRef.current = to;
    setLinkedState(to);
  }, []);
  /** Times running it didn't go where we sent it. Twice, and we leave its
   * slides be; once can be someone moving it at the same moment. */
  const missed = useRef(0);
  /** Where its own move brought us, which isn't to be sent back to it. */
  const led = useRef<{ itemId: string; slideIdx: number } | null>(null);
  /** The words on its slide, as last reported. */
  const up = useRef<string | null>(null);
  /** The slides we sent it to, which it'll report as if someone had moved. */
  const sent = useRef<{ text: string; at: number }[]>([]);
  const latest = useRef({ items, itemIdx, slideIdx, jumpTo, onChange, onError });
  latest.current = { items, itemIdx, slideIdx, jumpTo, onChange, onError };

  const swap = useCallback((to: boolean) => {
    if (showingRef.current === to) return;
    showingRef.current = to;
    setShowing(to);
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

  // One at a time, and only the newest: a run of quick moves ends in the
  // right place without stepping through each.
  const sending = useRef(false);
  const again = useRef(false);
  const send = useCallback(async () => {
    if (sending.current) {
      again.current = true;
      return;
    }
    sending.current = true;
    try {
      do {
        again.current = false;
        const { items, itemIdx, slideIdx } = latest.current;
        const slides = items[itemIdx]?.kind === "song" ? items[itemIdx].slides : [];
        const words = slides[slideIdx]?.lyrics ?? "";
        const from = led.current;
        if (from && from.itemId === items[itemIdx]?.itemId && from.slideIdx === slideIdx) continue;
        led.current = null;
        if (!linkedRef.current || (up.current !== null && sameWords(words, up.current))) continue;
        const list = await invoke<Playlist | null>("propresenter_playlist");
        // Things may have moved while we asked.
        if (again.current || !linkedRef.current) continue;
        let cue = list && cueOf(words, list, slides[slideIdx + 1]?.lyrics);
        if (list && !cue && slideIdx === 0) {
          // The blank that opens our song: its blank, if it has one there.
          const first = cueOf(slides.find((s) => s.lyrics.trim())?.lyrics ?? "", list);
          const opening = first && list.items.find((i) => i.index === first.item)?.slides[0];
          if (first && opening?.trim() === "") cue = { item: first.item, slide: 0, text: opening };
        }
        // Not "unless `list.at` is there already": that lags behind its slide.
        if (!list || !cue) continue;
        sent.current.push({ text: cue.text, at: Date.now() });
        const there = await invoke<boolean>("propresenter_show", { playlist: list.id, ...cue });
        up.current = there ? cue.text : null;
        if (there) missed.current = 0;
        else if (++missed.current >= 2 && linkedRef.current) {
          setLinked(false);
          latest.current.onError("Couldn't keep ProPresenter in step. Move its slides in ProPresenter.");
        }
      } while (again.current);
    } catch (err) {
      console.error("keeping ProPresenter in step failed:", err);
    } finally {
      sending.current = false;
    }
  }, [setLinked]);

  useEffect(() => {
    if (linked) void send();
    // Not on `linked`: whoever just put a song up there chose the slide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemIdx, slideIdx, items[itemIdx]?.itemId, send]);

  const heard = useCallback((text: string | null, next: string | null, first: boolean) => {
    sent.current = sent.current.filter((s) => Date.now() - s.at < ECHO_MS);
    const echo = sent.current.findIndex((s) => s.text === text);
    if (echo >= 0) {
      sent.current.splice(0, echo + 1);
      // Reports lag: with a newer one on its way, this isn't what's up.
      if (sent.current.length === 0) up.current = text;
      return;
    }
    up.current = text;
    // A blank slide inside a song says nothing either way.
    if (text !== null && !text.trim()) return;
    const { items, itemIdx, slideIdx, jumpTo } = latest.current;
    const here = items[itemIdx]?.kind === "song" ? items[itemIdx].slides[slideIdx]?.lyrics ?? "" : "";
    const same = text !== null && sameWords(text, here);
    const place = text === null ? null : same ? { itemIdx, slideIdx } : placeOf(text, items, { itemIdx, slideIdx }, next ?? "");
    const was = linkedRef.current;
    if (!place) setLinked(false);
    else if (!was && missed.current < 2) {
      // Only if it's in a playlist can we move it: a song opened from
      // ProPresenter's library leads us, and can't be led.
      invoke<Playlist | null>("propresenter_playlist")
        .then((list) => {
          if (up.current === text && list && cueOf(text!, list)) setLinked(true);
        })
        .catch(() => undefined);
    }
    if (!place || same) return;
    // Up since before we were listening: nobody has moved it, so the slide the
    // room is looking at stays.
    if (first && !was && !showingRef.current) return;
    led.current = { itemId: items[place.itemIdx]!.itemId, slideIdx: place.slideIdx };
    jumpTo(place.itemIdx, place.slideIdx);
  }, [setLinked]);

  useEffect(() => {
    if (!isInTauri()) return;
    let over = false;
    const stop: (() => void)[] = [];
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      stop.push(
        await listen<{ running: boolean; connected: boolean }>(PROPRESENTER_STATE_EVENT, ({ payload }) => {
          setState(payload);
          if (!payload.connected) {
            up.current = null;
            missed.current = 0;
            setLinked(false);
          }
          // It closed: the room would be left with the computer's desktop.
          if (!payload.running) swapRef.current(false);
        }),
        await listen<{ text: string | null; next: string | null; first: boolean }>(PROPRESENTER_TEXT_EVENT, ({ payload }) =>
          heard(payload.text, payload.next, payload.first),
        ),
      );
      if (over) return stop.forEach((s) => s());
      // Asked for once we're listening, or the first answer would be missed.
      void invoke("propresenter_watch", { on: true }).catch(() => undefined);
    });
    return () => {
      over = true;
      stop.forEach((s) => s());
      void invoke("propresenter_watch", { on: false }).catch(() => undefined);
    };
  }, [heard, setLinked]);

  const handOver = useCallback(() => swap(true), [swap]);
  const takeBack = useCallback(() => swap(false), [swap]);
  const move = useCallback((next: boolean) => {
    void invoke("propresenter_move", { next }).catch(() => undefined);
  }, []);

  return { ...state, showing, linked, handOver, takeBack, move };
}

/**
 * What the arrow keys and the clicker do: ours, or, while ProPresenter has the
 * projector, its next and previous slide and nothing else. It may be on
 * something we haven't got.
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
