/**
 * Operator side of band screens.
 *
 * Publishes the running service to the band server and applies what the
 * leader's screen asks for. Inert until the server is started — no queries,
 * no events — so a church that never uses band screens pays nothing.
 *
 * A leader command (song, slide, blank) is applied through the same actions
 * the operator's own clicks use, so it counts as a manual move everywhere else (recording, the
 * AI's override handling) and the operator grid follows it like any click.
 */

import { ulid } from "@/core/ids";
import { steadyNow } from "@/lib/steadyNow";
import { Commands, isOutdone, type Answer } from "@/core/room";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { serviceTranspose, storedChartWithKey, type ChordChart } from "@/lib/chords/chart";
import { transposeKey } from "@/lib/chords/chord";
import { isInTauri } from "@/lib/invoke";
import {
  BAND_CLIENTS_EVENT,
  BAND_COMMAND_EVENT,
  BAND_LEADERS_EVENT,
  clampTranspose,
  askOf,
  isBandCommand,
  type BandCommand,
  type Beside,
  type BandPosition,
  type BandSetlist,
} from "@/lib/band/protocol";
import type { JumpHoldApi } from "@/lib/presentation/jumpHold";
import type { BlankMode, PresentationContext } from "@/lib/presentation/state";
import { onlineRoom } from "@/lib/band/onlineRoom";
import { hostedRoom, type HostedRoomState } from "@/lib/band/hostedRoom";
import { accountStatus, liveOrganization, organizationsNotFollowing, type Membership } from "@/lib/account";
import { FEATURES } from "@/lib/features";
import { useOnlineRoom, type OnlineRoomApi } from "@/lib/band/useOnlineRoom";
import {
  bandClear,
  bandInfo,
  bandPublish,
  bandStart,
  getSongCharts,
  listLibraries,
  type BandInfo,
} from "@/lib/tauri";

/** Remembered across launches: once a church turns band screens on, they come back on. */
const AUTOSTART_KEY = "band_screens_autostart";

function readAutostart(): boolean {
  try {
    return localStorage.getItem(AUTOSTART_KEY) === "1";
  } catch {
    return false;
  }
}

function writeAutostart(on: boolean) {
  try {
    localStorage.setItem(AUTOSTART_KEY, on ? "1" : "0");
  } catch {
    // private mode — the operator just clicks the button again next time
  }
}

export interface BandHostOptions {
  ctx: PresentationContext;
  itemIdx: number;
  slideIdx: number;
  blankMode: BlankMode;
  jumpTo: (itemIdx: number, slideIdx: number) => void;
  /**
   * Insert a library song right after the current one and persist it,
   * resolving to the new setlist item's id (null if it failed). Absent where
   * the set can't be edited live — the leader's screen then hides the option.
   */
  addSong?: (songId: string) => Promise<string | null>;
  /** The view's blank toggle — the leader's blank/show goes through it. */
  toggleBlank?: (mode: Exclude<BlankMode, "none">) => void;
  /** Take off the automatic blank (`useAutoBlank`) — a leader's Show does. */
  liftBlank?: () => void;
  /**
   * Save a song's key for this service (null: its own key) — the same change
   * as the key badge in the view. The leader's transpose goes through it, so
   * the key they pick is kept with the setlist and shows on the operator's
   * screen. Without it a transpose lasts only while the service runs.
   */
  setKey?: (itemId: string, key: string | null) => void;
  /**
   * AI jumps waiting for the leader (single-screen view only): shown on the
   * leader's screen, answered from it, and told how many leaders are on.
   */
  jumpHold?: JumpHoldApi;
  /** ProPresenter on this computer, for the leader to know who shows what. */
  beside?: Beside;
  /** The number of the last person's move (`usePresentationSession`). */
  lastMove?: () => number;
  /** When one was last made by hand (`steadyNow`). A spoken one is put on
   * screen seconds after it was said, so it doesn't count against a tap. */
  lastMoveAt?: () => number;
}

export interface BandHostApi {
  /** Null until band screens are switched on. */
  info: BandInfo | null;
  clients: number;
  /** Devices on the local band server with the leader controls unlocked. */
  leaders: number;
  /** Switch the local band server on; `remember` (default) brings it back next launch. */
  start: (remember?: boolean) => Promise<void>;
  error: string | null;
  /** The online room: for when devices can't reach this computer. App-wide,
   * so one started in the setlist editor carries on into the service. */
  online?: OnlineRoomApi;
  /** The organization's hosted live room, when this computer is signed in to one. */
  hosted?: HostedRoomState;
  /** This computer's own library is open: organizations whose band devices
   * don't follow this service. */
  notFollowing?: string[];
}

export { serviceTranspose } from "@/lib/chords/chart";

/** Build the setlist snapshot. Exported for tests. */
export function buildBandSetlist(
  ctx: PresentationContext,
  charts: Record<string, ChordChart | null>,
  transposes: Record<string, number>,
  canAddSongs = false,
): BandSetlist {
  return {
    setlistId: ctx.setlistId,
    name: ctx.setlistName,
    canAddSongs,
    songs: ctx.items.map((it) => ({
      itemId: it.itemId,
      songId: it.song.id,
      title: it.song.title,
      author: it.song.author,
      slides: it.slides.map((s) => ({ section: s.section, lyrics: s.lyrics })),
      chart: charts[it.song.id] ?? null,
      transpose: transposes[it.itemId] ?? serviceTranspose(charts[it.song.id] ?? null, it.songKey),
    })),
  };
}

/** What a leader command asks the operator to do, or null if it's stale. Exported for tests. */
export function resolveBandCommand(
  command: BandCommand,
  ctx: PresentationContext,
):
  | { type: "jump"; itemIdx: number; slideIdx: number }
  | { type: "transpose"; itemId: string; semitones: number }
  | { type: "add"; songId: string; goNow: boolean; key: string | null }
  | { type: "blank"; on: boolean }
  | null {
  if (command.kind === "add_song") {
    return { type: "add", songId: command.songId, goNow: command.when === "now", key: command.key ?? null };
  }
  if (command.kind === "set_blank") return { type: "blank", on: command.on };
  // Answered by the waiting jump itself (`applyCommandRef`), not here.
  if (command.kind === "jump_answer" || command.kind === "clock") return null;
  const idx = ctx.items.findIndex((it) => it.itemId === command.itemId);
  if (idx < 0) return null; // the song was removed after the leader's screen drew it
  // Slide 0 is the blank that opens every song.
  if (command.kind === "go_to_song") return { type: "jump", itemIdx: idx, slideIdx: 0 };
  if (command.kind === "go_to_slide") {
    // The song was edited after the leader's screen drew it.
    if (command.slideIdx >= ctx.items[idx]!.slides.length) return null;
    return { type: "jump", itemIdx: idx, slideIdx: command.slideIdx };
  }
  return { type: "transpose", itemId: command.itemId, semitones: clampTranspose(command.semitones) };
}

/**
 * Just the band server: switch it on, and what devices need to join (address,
 * PIN, how many are connected). Publishes nothing, so it's safe outside a
 * service — the set editor uses it so the band and leader can connect their
 * devices before the service starts (they wait on "Waiting for the service
 * to start" until it does). `useBandHost` builds on it.
 */
export function useBandServer(): BandHostApi {
  const [info, setInfo] = useState<BandInfo | null>(null);
  const [clients, setClients] = useState(0);
  const [leaders, setLeaders] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const running = info !== null;

  const start = useCallback(async (remember = true) => {
    try {
      const i = await bandStart();
      setInfo(i);
      setClients(i.clients);
      setLeaders(i.leaders ?? 0);
      setError(null);
      if (remember) writeAutostart(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  // Pick up a server already running (started from another view), or bring
  // it back if the church had it on last time.
  useEffect(() => {
    if (!isInTauri()) return;
    let cancelled = false;
    void bandInfo()
      .then((i) => {
        if (cancelled) return;
        if (i) {
          setInfo(i);
          setClients(i.clients);
          setLeaders(i.leaders ?? 0);
        } else if (readAutostart()) {
          void start();
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [start]);

  // Device count, straight from the server.
  useEffect(() => {
    if (!running || !isInTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      const un = await listen<number>(BAND_CLIENTS_EVENT, (e) => setClients(e.payload));
      const unLeaders = await listen<number>(BAND_LEADERS_EVENT, (e) => setLeaders(e.payload));
      unlisten = () => {
        un();
        unLeaders();
      };
      if (cancelled) unlisten();
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [running]);

  const online = useOnlineRoom({
    // Same PIN as the local server, so a leader's saved PIN works either way.
    getPin: async () => (await bandInfo())?.pin ?? (await bandStart()).pin,
  });

  return useMemo(
    () => ({ info, clients, leaders, start, error, online }),
    [info, clients, leaders, start, error, online],
  );
}

const noMoves = () => 0;
const never = () => Number.NEGATIVE_INFINITY;

export function useBandHost(opts: BandHostOptions): BandHostApi {
  const { ctx, itemIdx, slideIdx, blankMode, jumpTo, addSong, toggleBlank, liftBlank, setKey, jumpHold, beside, lastMove = noMoves, lastMoveAt = never } = opts;
  const server = useBandServer();
  const { info } = server;

  const hosted = useSyncExternalStore(hostedRoom.subscribe, hostedRoom.getState);
  // Jumps wait only while a leader's screen is there to answer: one unlocked
  // on this computer's band server, or on one of the online rooms while it's
  // connected. No leader, no wait.
  const room = useSyncExternalStore(onlineRoom.subscribe, onlineRoom.getState);
  const leadersOn =
    (info !== null ? server.leaders : 0) +
    (hosted.connection === "live" ? hosted.leaders : 0) +
    (room.connection === "live" ? room.leaders : 0);
  const setHoldLeaders = jumpHold?.setLeaders;
  useEffect(() => {
    setHoldLeaders?.(leadersOn);
  }, [setHoldLeaders, leadersOn]);
  const holdNotice = jumpHold?.notice ?? null;
  useEffect(() => {
    if (info !== null) void bandPublish("jump_hold", holdNotice).catch(() => undefined);
    // What the microphone heard stays in the building: online, only the song.
    const online = holdNotice && { ...holdNotice, words: "" };
    onlineRoom.tell("jump_hold", online);
    hostedRoom.tell("jump_hold", online);
  }, [info, holdNotice]);
  const jumpHoldRef = useRef(jumpHold);
  jumpHoldRef.current = jumpHold;
  const [charts, setCharts] = useState<Record<string, ChordChart | null>>({});
  const [transposes, setTransposes] = useState<Record<string, number>>({});

  // Leader commands come from the local server (a Tauri event) and from the
  // online room; both land here. Set below, once everything it needs exists.
  const applyCommandRef = useRef<(command: unknown) => void>(() => undefined);
  const online = server.online!;
  useEffect(() => {
    onlineRoom.setCommandHandler((c) => applyCommandRef.current(c));
    return () => onlineRoom.setCommandHandler(null);
  }, []);
  // Signed in to an organization that runs the live set: its hosted room
  // opens on its own, with the local band server alongside as the fallback.
  const [liveOrg, setLiveOrg] = useState<Membership | null>(null);
  const [notFollowing, setNotFollowing] = useState<string[]>([]);
  useEffect(() => {
    // Outside the app (browser preview) this is the mock account.
    if (!FEATURES.account) return;
    let live = true;
    // The open library decides: a service goes live where its songs are.
    Promise.all([accountStatus(), listLibraries().catch(() => [])]).then(
      ([s, libraries]) => {
        if (!live) return;
        const open = libraries.find((l) => l.open)?.id;
        const org = liveOrganization(s, open);
        setLiveOrg(org);
        setNotFollowing(organizationsNotFollowing(s, open).map((m) => m.orgName));
        // The room stays open between services: this one isn't that
        // organization's, so it mustn't go there.
        if (!org) hostedRoom.stop();
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  const startServer = server.start;
  useEffect(() => {
    if (!liveOrg) return;
    hostedRoom.start({ orgId: liveOrg.orgId, orgName: liveOrg.orgName });
    if (!info) void startServer(false);
    // `info` is checked only when the organization is picked: the server
    // stays on once started.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveOrg, startServer]);
  useEffect(() => {
    hostedRoom.setCommandHandler((c) => applyCommandRef.current(c));
    return () => hostedRoom.setCommandHandler(null);
  }, []);

  const localRunning = info !== null;
  const onlineActive = online.room !== null;
  const hostedActive = hosted.org !== null;
  // Publishing (and fetching charts) while any path is on.
  const running = localRunning || onlineActive || hostedActive;

  // Charts for the songs in the service.
  const songIdsKey = useMemo(() => [...new Set(ctx.items.map((it) => it.song.id))].sort().join(","), [ctx.items]);
  useEffect(() => {
    if (!running || !songIdsKey) return;
    let cancelled = false;
    void getSongCharts(songIdsKey.split(","))
      .then((rows) => {
        if (cancelled) return;
        const out: Record<string, ChordChart | null> = {};
        for (const [id, row] of Object.entries(rows)) out[id] = storedChartWithKey(row);
        setCharts(out);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [running, songIdsKey]);

  const canAddSongs = addSong !== undefined;
  const setlist = useMemo(
    () => buildBandSetlist(ctx, charts, transposes, canAddSongs),
    [ctx, charts, transposes, canAddSongs],
  );
  // This service, and how many snapshots it has sent (`isOlder`).
  const [service] = useState(() => ulid());
  const sent = useRef(0);
  useEffect(() => {
    const data: BandSetlist = { ...setlist, service, n: ++sent.current };
    if (localRunning) void bandPublish("setlist", data).catch(() => undefined);
    if (onlineActive) onlineRoom.publish("setlist", data);
    if (hostedActive) hostedRoom.publish("setlist", data);
  }, [service, localRunning, onlineActive, hostedActive, setlist]);

  const itemId = ctx.items[itemIdx]?.itemId ?? null;
  useEffect(() => {
    const position: BandPosition = { itemIdx, slideIdx, itemId, blankMode, beside, service, n: ++sent.current };
    if (localRunning) void bandPublish("position", position).catch(() => undefined);
    if (onlineActive) onlineRoom.publish("position", position);
    if (hostedActive) hostedRoom.publish("position", position);
  }, [service, localRunning, onlineActive, hostedActive, itemIdx, slideIdx, itemId, blankMode, beside]);

  // Where devices in the hosted room can reach this computer if the room
  // can't be reached; the leader's address carries the local PIN.
  const lanBase = info?.urls[0] ?? null;
  const lanPin = info?.pin ?? null;
  useEffect(() => {
    if (hostedActive && lanBase && lanPin) {
      hostedRoom.publish("lan", { band: `${lanBase}/band`, leader: `${lanBase}/leader?pin=${lanPin}` });
    }
  }, [hostedActive, lanBase, lanPin]);

  // Devices that fell back to this computer go back to the hosted room as
  // soon as it's reachable again.
  const hostedLive = hosted.connection === "live";
  useEffect(() => {
    if (localRunning && hostedActive) void bandPublish("hosted", { live: hostedLive }).catch(() => undefined);
  }, [localRunning, hostedActive, hostedLive]);

  // Leader commands. Refs so the listener is registered once, not per render.
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const jumpToRef = useRef(jumpTo);
  jumpToRef.current = jumpTo;
  const addSongRef = useRef(addSong);
  addSongRef.current = addSong;
  const toggleBlankRef = useRef(toggleBlank);
  toggleBlankRef.current = toggleBlank;
  const liftBlankRef = useRef(liftBlank);
  liftBlankRef.current = liftBlank;
  const besideRef = useRef(beside);
  besideRef.current = beside;
  const blankModeRef = useRef(blankMode);
  blankModeRef.current = blankMode;
  const setKeyRef = useRef(setKey);
  setKeyRef.current = setKey;
  const chartsRef = useRef(charts);
  chartsRef.current = charts;

  // "Go now" on a song the leader just added: the set has to be saved and
  // rebuilt before there's a slide to jump to (`jumpTo` clamps to the
  // current context), so wait for the new item to show up. Anyone moving the
  // screen meanwhile is the newer wish: then it's only added.
  const [pendingJump, setPendingJump] = useState<{ itemId: string; asked: number } | null>(null);
  useEffect(() => {
    if (!pendingJump) return;
    const idx = ctx.items.findIndex((it) => it.itemId === pendingJump.itemId);
    if (idx < 0) return;
    setPendingJump(null);
    if (lastMove() === pendingJump.asked) jumpToRef.current(idx, 0);
  }, [ctx, pendingJump, lastMove]);
  const [commands] = useState(() => new Commands());
  // When the slide, and the blank, on screen were chosen. A leader's own tap
  // counts from when it was made, not from when it got here: their next one
  // may have been held up with it.
  const tapped = useRef({ move: -1, at: 0 });
  const slideChosenAt = () => (tapped.current.move === lastMove() ? tapped.current.at : lastMoveAt());
  const blankChosen = useRef({ mode: blankMode, at: Number.NEGATIVE_INFINITY });
  useEffect(() => {
    if (blankChosen.current.mode !== blankMode) blankChosen.current = { mode: blankMode, at: steadyNow() };
  }, [blankMode]);
  applyCommandRef.current = (payload: unknown) => {
    if (!isBandCommand(payload)) return;
    const ask = askOf(payload);
    // Never from the future: a computer that slept can make a device's dates
    // run ahead, and every later tap would then lose to that one.
    if (ask.at !== undefined) ask.at = Math.min(ask.at, steadyNow());
    const answer = (ok: boolean, why?: Answer["why"], taken?: boolean) => {
      if (!ask.id) return;
      const data: Answer = { id: ask.id, ok, now: steadyNow(), ...(why ? { why } : {}), ...(taken ? { taken } : {}) };
      if (localRunning) void bandPublish("answer", data).catch(() => undefined);
      onlineRoom.tell("answer", data);
      hostedRoom.tell("answer", data);
    };
    if (payload.kind === "clock") return answer(true);
    const taken = commands.take(ask, steadyNow());
    if (taken === "repeat") return;
    if (taken === "late") return answer(false, "late");
    if (payload.kind === "jump_answer") {
      jumpHoldRef.current?.answer(payload.id, payload.go);
      return answer(true);
    }
    const action = resolveBandCommand(payload, ctxRef.current);
    if (action === null) return answer(false, "gone");
    if (action.type === "jump" && isOutdone(ask.at, slideChosenAt())) return answer(false, "newer");
    // Nothing of ours is on the projector: a blank would only wait there.
    if (action.type === "blank" && action.on && (besideRef.current === "following" || besideRef.current === "moving-its")) {
      return answer(false, "gone");
    }
    if (action.type === "blank" && isOutdone(ask.at, blankChosen.current.at)) return answer(false, "newer");
    if (action.type !== "add") answer(true);
    if (action?.type === "jump") {
      jumpToRef.current(action.itemIdx, action.slideIdx);
      tapped.current = { move: lastMove(), at: ask.at ?? steadyNow() };
    } else if (action?.type === "blank") {
      // "Blank" means black; "show" clears whichever blank is up (the
      // operator may have used white).
      const current = blankModeRef.current;
      if (action.on && current !== "black") toggleBlankRef.current?.("black");
      else if (!action.on && current !== "none") toggleBlankRef.current?.(current);
      if (!action.on) liftBlankRef.current?.();
      // Two taps can come together after a stall: the second must see what
      // the first did, or it would undo it.
      blankModeRef.current = action.on ? "black" : "none";
      blankChosen.current = { mode: blankModeRef.current, at: ask.at ?? steadyNow() };
    } else if (action?.type === "transpose") {
      // Kept as the song's key for this service when the chart says what key
      // it's in; otherwise only for as long as the service runs.
      const item = ctxRef.current.items.find((it) => it.itemId === action.itemId);
      const chartKey = item ? chartsRef.current[item.song.id]?.key : null;
      const save = setKeyRef.current;
      if (save && chartKey) {
        save(action.itemId, action.semitones % 12 === 0 ? null : transposeKey(chartKey, action.semitones));
        setTransposes(({ [action.itemId]: _dropped, ...rest }) => rest);
      } else {
        setTransposes((prev) => ({ ...prev, [action.itemId]: action.semitones }));
      }
    } else if (action?.type === "add") {
      const add = addSongRef.current;
      if (!add) return answer(false, "gone");
      const asked = isOutdone(ask.at, slideChosenAt()) ? -1 : lastMove();
      answer(true, undefined, true);
      void add(action.songId).then((newItemId) => {
        answer(newItemId !== null, newItemId === null ? "gone" : undefined);
        // "Fits next" moved it: keep that key with the setlist, like a badge change.
        if (newItemId && action.key) setKeyRef.current?.(newItemId, action.key);
        if (newItemId && action.goNow) setPendingJump({ itemId: newItemId, asked });
      });
    }
  };
  useEffect(() => {
    if (!localRunning || !isInTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      const un = await listen<unknown>(BAND_COMMAND_EVENT, (e) => applyCommandRef.current(e.payload));
      if (cancelled) un();
      else unlisten = un;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [localRunning]);

  // The service ended: tell the band's screens there's nothing to follow —
  // on the local server and in the online room, which both stay open.
  useEffect(() => {
    return () => {
      if (isInTauri()) void bandClear().catch(() => undefined);
      onlineRoom.idle();
      hostedRoom.idle();
    };
  }, []);

  return useMemo(() => ({ ...server, hosted: hostedActive ? hosted : undefined, notFollowing }), [server, hosted, hostedActive, notFollowing]);
}
