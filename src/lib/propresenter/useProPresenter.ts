/**
 * ProPresenter on the same computer: handing it the projector and taking it
 * back, and keeping the two on the same slide
 * (docs/done/PROPRESENTER_AND_BAND_CHARTS.md).
 *
 * Ours follow ProPresenter's while it's on one of the service's songs. Its
 * slides are never touched until someone turns that on for this service
 * (`setControl`); then whoever moves ours moves both: a person, the clicker,
 * the leader, the AI. On anything else (a notice, the sermon, a cleared
 * screen) ProPresenter is left alone, and our slides stay put.
 *
 * That needs its network setting; handing the projector over doesn't.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { invoke, isInTauri } from "@/lib/invoke";
import type { PresentationActions } from "@/lib/presentation/hook";
import { setAudienceAside } from "@/lib/presentation/projection";
import { cueOf, placeOf, sameWords, saysLittle, type Playlist } from "@/lib/propresenter/match";
import type { PresentationItem } from "@/lib/presentation/state";

export const PROPRESENTER_STATE_EVENT = "propresenter://state";
export const PROPRESENTER_TEXT_EVENT = "propresenter://text";

/** ProPresenter has nothing on the projector: we stay (projector.rs). */
const NOTHING_BEHIND = "propresenter-not-showing";
/** How long a slide we sent it to may take to be reported back. */
const ECHO_MS = 2000;
/** Reading its playlist reads every song in it, so not on every move. The
 * slide itself is checked again right before we go to it. */
const PLAYLIST_MS = 60_000;
/** It says which item is up a moment after it says the slide. */
const SETTLE_MS = 200;

/** What came of sending it to a slide (`propresenter_show`). */
export type Shown =
  | { kind: "there" }
  /** It wasn't on the slide we thought: someone moved it, so we didn't. */
  | { kind: "moved"; text: string | null; next: string | null }
  /** That slide has changed since we read the playlist, so we didn't go. */
  | { kind: "stale" }
  /** We asked, and it didn't come up. */
  | { kind: "missed" };

export interface ProPresenterApi {
  /** ProPresenter is open on this computer. */
  running: boolean;
  /** It has the projector. */
  showing: boolean;
  /** Its slides can be read and moved (Enable Network is on). */
  connected: boolean;
  /** Someone chose, for this service, that our moves move its slides too. */
  control: boolean;
  setControl: (on: boolean) => void;
  /** Control is on and it's on one of our songs, so our moves reach it. */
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
  const [control, setControlState] = useState(false);
  const controlRef = useRef(false);
  const playlist = useRef<{ list: Playlist; at: number } | null>(null);
  /** Times running it didn't go where we sent it. Twice, and we leave its
   * slides be; once can be someone moving it at the same moment. */
  const missed = useRef(0);
  /** Where its own move brought us, which isn't to be sent back to it. */
  const led = useRef<{ itemId: string; slideIdx: number } | null>(null);
  /** The words on its slide, as last reported. */
  const up = useRef<string | null>(null);
  const upNext = useRef<string | null>(null);
  /** How many times someone has moved it, to tell whether one did meanwhile. */
  const reports = useRef(0);
  /** The slides we sent it to, which it'll report as if someone had moved. */
  const sent = useRef<{ text: string; at: number }[]>([]);
  const latest = useRef({ items, itemIdx, slideIdx, jumpTo, onChange, onError });
  latest.current = { items, itemIdx, slideIdx, jumpTo, onChange, onError };

  const swap = useCallback((to: boolean) => {
    if (showingRef.current === to) return;
    showingRef.current = to;
    setShowing(to);
    latest.current.onChange(to);
    setAudienceAside(to).then(() => {
      // What the room sees now may have been up since before we looked.
      if (to && showingRef.current && up.current !== null) heardRef.current(up.current, upNext.current, false);
    }, (err) => {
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
  const heardRef = useRef<(text: string | null, next: string | null, first: boolean) => void>(() => undefined);
  const swapRef = useRef(swap);
  swapRef.current = swap;

  const readPlaylist = useCallback(async () => {
    const had = playlist.current;
    if (had && Date.now() - had.at < PLAYLIST_MS) return had.list;
    const list = await invoke<Playlist | null>("propresenter_playlist");
    playlist.current = list && { list, at: Date.now() };
    return list;
  }, []);
  const setControl = useCallback((on: boolean) => {
    controlRef.current = on;
    setControlState(on);
    // The last word is there: a move already on its way stops too.
    void invoke("propresenter_control", { on }).catch(() => undefined);
    missed.current = 0;
    playlist.current = null;
    setLinked(false);
    // From the slide it's on: turning this on moves nothing over there.
    if (on && up.current !== null) heardRef.current(up.current, upNext.current, false);
  }, [setLinked]);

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
    let reread = false;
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
        const list = await readPlaylist();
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
        const expect = [...new Set([...(up.current === null ? [] : [up.current]), ...sent.current.map((s) => s.text)])];
        sent.current.push({ text: cue.text, at: Date.now() });
        // Words can't tell a song's blank from somebody's picture; the item can.
        const within = up.current !== null && saysLittle(up.current) ? (list.at?.[0] ?? null) : null;
        const before = reports.current;
        const shown = await invoke<Shown>("propresenter_show", { playlist: list.id, ...cue, expect, within });
        if (!controlRef.current) continue;
        if (shown.kind === "moved") {
          // Whoever is at ProPresenter wins, and ours goes there.
          again.current = false;
          sent.current = [];
          if (shown.text !== null && saysLittle(shown.text)) setLinked(false);
          heardRef.current(shown.text, shown.next, false);
          continue;
        }
        if (shown.kind === "stale") {
          sent.current.pop();
          if (!reread) {
            reread = true;
            playlist.current = null;
            again.current = true;
            continue;
          }
        }
        // Someone moved it meanwhile, and that's already been heard.
        if (reports.current !== before) continue;
        if (shown.kind === "there") {
          up.current = cue.text;
          list.at = [cue.item, cue.slide];
          missed.current = 0;
        } else {
          playlist.current = null;
          if (++missed.current >= 2 && controlRef.current) {
            setControl(false);
            latest.current.onError("Couldn't move ProPresenter's slides, so Church Slides has stopped controlling them.");
          }
        }
      } while (again.current);
    } catch (err) {
      console.error("keeping ProPresenter in step failed:", err);
    } finally {
      sending.current = false;
    }
  }, [readPlaylist, setControl, setLinked]);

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
    upNext.current = next;
    reports.current++;
    const { items, itemIdx, slideIdx, jumpTo } = latest.current;
    const here = items[itemIdx]?.kind === "song" ? items[itemIdx].slides[slideIdx]?.lyrics ?? "" : "";
    const same = text !== null && sameWords(text, here);
    const place = text === null ? null : same ? { itemIdx, slideIdx } : placeOf(text, items, { itemIdx, slideIdx }, next ?? "");
    const was = linkedRef.current;
    if (text !== null && saysLittle(text)) {
      // A blank inside the song, or somebody's picture: the item tells.
      const at = playlist.current?.list.at?.[0];
      if (was) {
        setTimeout(() => {
          if (up.current !== text || !linkedRef.current) return;
          invoke<number | null>("propresenter_item")
            .catch(() => null)
            .then((item) => {
              if (up.current === text && linkedRef.current && (item === null || item !== at)) setLinked(false);
            });
        }, SETTLE_MS);
      }
    } else if (!place) setLinked(false);
    else if (!was && controlRef.current) {
      // Only if it's in a playlist can we move it: a song opened from
      // ProPresenter's library leads us, and can't be led.
      readPlaylist()
        .then((list) => {
          const cue = list && cueOf(text!, list, next ?? "");
          if (!cue || !controlRef.current || up.current !== text) return;
          list.at = [cue.item, cue.slide];
          setLinked(true);
        })
        .catch(() => undefined);
    } else if (was && playlist.current) {
      // Of a part sung again, which time it's on.
      const { list } = playlist.current;
      const cue = cueOf(text!, list, next ?? "");
      if (cue) list.at = [cue.item, cue.slide];
    }
    if (!place || same) return;
    // Up since before we were listening: nobody has moved it, so the slide the
    // room is looking at stays.
    if (first && !controlRef.current && !showingRef.current) return;
    led.current = { itemId: items[place.itemIdx]!.itemId, slideIdx: place.slideIdx };
    jumpTo(place.itemIdx, place.slideIdx);
  }, [setLinked, readPlaylist]);
  heardRef.current = heard;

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
            playlist.current = null;
            setLinked(false);
          }
          // Another copy of it, opened later, is somebody's to hand over anew.
          if (!payload.running && controlRef.current) {
            setControl(false);
            latest.current.onError("ProPresenter closed, so Church Slides has stopped controlling its slides.");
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
  }, [heard, setLinked, setControl]);

  const handOver = useCallback(() => swap(true), [swap]);
  const takeBack = useCallback(() => swap(false), [swap]);
  const move = useCallback((next: boolean) => {
    void invoke("propresenter_move", { next }).catch(() => undefined);
  }, []);

  return { ...state, showing, control, setControl, linked, handOver, takeBack, move };
}

/**
 * What the arrow keys and the clicker do: ours, or, while ProPresenter has the
 * projector and we control it, its next and previous slide and nothing else. It may be on
 * something we haven't got.
 */
export function useKeysFor(ours: PresentationActions, showing: boolean, its: boolean, move: (next: boolean) => void): PresentationActions {
  return useMemo(() => {
    const nothing = () => undefined;
    // Nothing of ours is on the projector to blank: it would wait, and black
    // out the room on the way back.
    if (!its) return showing ? { ...ours, toggleBlank: nothing } : ours;
    return {
      ...ours,
      nextSlide: () => move(true),
      prevSlide: () => move(false),
      nextSong: nothing,
      prevSong: nothing,
      jumpTo: nothing,
      toggleBlank: nothing,
    };
  }, [ours, showing, its, move]);
}
