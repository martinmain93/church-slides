/**
 * Device side of band screens: one WebSocket to the desktop app, kept alive.
 *
 * Church Wi-Fi drops, tablets sleep, people walk out of range. So:
 *  - reconnect forever, backing off to a few seconds between tries;
 *  - treat silence as death: the device pings every 10 s and the local
 *    server also ticks every 4 s; if nothing arrives for 12 s the socket is
 *    torn down and reopened (a phone that slept often holds a socket that
 *    *looks* open but is dead). On the online relay the "pong" comes from
 *    Cloudflare itself without waking the room, so keeping alive is free;
 *  - reconnect straight away when the page becomes visible again;
 *  - never merge updates — every (re)connect gets the full current state from
 *    the server, so there's nothing to get out of sync.
 */

import { ulid } from "@/core/ids";
import { HostClock, isNews, isOlder, LATE_MS, TAP_WAIT_MS, type Stamp } from "@/core/room";
import { steadyNow } from "@/lib/steadyNow";
import { trustedServer } from "@/lib/band/memberSignIn";
import { useCallback, useEffect, useRef, useState } from "react";

import type { JumpHoldNotice } from "@/lib/presentation/jumpHold";
import type { LibrarySong } from "@/lib/band/librarySearch";
import type {
  BandCommand,
  BandPosition,
  BandSetlist,
  ClientMessage,
  ServerMessage,
} from "@/lib/band/protocol";

/** A slow thing the slides computer has said it's doing may take this long. */
const TAKEN_WAIT_MS = 10_000;
/** Out of reach, ask for the slides computer this often at first, and less and
 * less: each one wakes an online room. */
const ASK_EVERY_MS = { first: 2000, last: 60_000 };
/** The slides computer's own server says something every 4 s. This long
 * without: out of reach, though the socket still looks open. */
const TICKS_MISSED_MS = 7000;

export interface Picked {
  itemId: string;
  /** Absent: the start of the song. */
  slideIdx?: number;
}

/** What a tap changes. A newer one of the same sort takes its place; one of
 * another sort is waited for alongside it. */
type Sort = "slide" | "blank" | "add" | "other";

interface Tap {
  id: string;
  sort: Sort;
  command: BandCommand;
  /** When it was made, by this device's clock. */
  made: number;
  /** Already sent a second time. */
  again: boolean;
  target: Picked | null;
  blank: boolean | null;
}
type Taps = Partial<Record<Sort, Tap>>;

const withId = (taps: Taps, id: string) => Object.values(taps).find((t) => t.id === id);

/** The word for a tap in "… didn't go through". */
function nameOf(tap: Tap): string {
  if (tap.sort === "slide") return tap.target?.slideIdx === undefined ? "Song" : "Slide";
  if (tap.sort === "blank") return tap.blank ? "Blank" : "Show";
  return "That";
}

/** Whether the projector now shows what a tap asked for. */
const shows = ({ target, blank }: Tap, at: BandPosition) =>
  target
    ? target.itemId === at.itemId && (target.slideIdx ?? 0) === at.slideIdx
    : blank !== null && blank === (at.blankMode !== "none");

export interface Adding {
  songId: string;
  when: "next" | "now";
  failed: boolean;
}

export type ConnectionStatus = "connecting" | "live" | "reconnecting";

export interface BandConnection {
  status: ConnectionStatus;
  /** Hosted room: the slides computer's address on the church's network. */
  lanUrl: string | null;
  /** Local band server: the hosted room is reachable again. */
  hostedLive: boolean;
  /** Hosted room: this band link was removed (or never worked); retrying won't help. */
  linkRemoved: boolean;
  setlist: BandSetlist | null;
  position: BandPosition | null;
  /** Server says no service is running. */
  idle: boolean;
  /** Leader controls unlocked (PIN accepted). */
  isLeader: boolean;
  pinRejected: boolean;
  /** Too many wrong PINs from this device: it has to wait a few minutes. */
  tooManyTries: boolean;
  lastError: string | null;
  send: (command: BandCommand) => boolean;
  /** The library, once `requestLibrary` has fetched it (leader only). */
  library: LibrarySong[] | null;
  /** Ask for a fresh copy of the library; the current one stays usable meanwhile. */
  requestLibrary: () => void;
  /** What the leader tapped and the slides computer hasn't shown yet: a song, or a slide of it. */
  picked: Picked | null;
  /** The leader just tapped "Blank" (true) or "Show" (false), not done yet; null otherwise. */
  blanking: boolean | null;
  /** The leader's taps that didn't reach the slides computer in time, by name ("Slide", "Show").
   * Until the next tap, or the slide moves on. A song that couldn't be added is `adding`. */
  tapsFailed: readonly string[];
  /** The library song being added, or that couldn't be; null once it's in. */
  adding: Adding | null;
  /** The connection is there, and the slides computer doesn't answer on it. */
  unanswered: boolean;
  /** Take the message away: they're tapping again. */
  dismissTapFailed: () => void;
  /** An AI jump to another song waiting for the leader's OK; null otherwise. */
  jumpHold: JumpHoldNotice | null;
}

const SILENCE_LIMIT_MS = 12_000;

/** Whether the server refuses this band link (removed, or its organization
 * deleted). `false` when it can't be asked: offline isn't removed. */
export async function bandLinkRefused(link: { server: string; token: string }): Promise<boolean> {
  try {
    const res = await fetch(`${link.server}/band/v1/me`, { headers: { Authorization: `Bearer ${link.token}` } });
    return res.status === 401;
  } catch {
    return false;
  }
}
const PING_EVERY_MS = 10_000;

/**
 * A band link to an organization's hosted live room:
 * `https://churchslides.app/live/#s=<server>&t=<band link token>`. The token
 * stays in the fragment, which browsers never send to a server.
 */
export function hostedLink(loc: Pick<Location, "hash"> = window.location): { server: string; token: string } | null {
  const params = new URLSearchParams((loc.hash ?? "").replace(/^#/, ""));
  const server = params.get("s");
  const token = params.get("t");
  const trusted = trustedServer(server);
  if (!trusted || !token) return null;
  return { server: trusted, token };
}

/** The slides computer's address on the building's network, only if it's a
 * plain web address: the page navigates to it, so anything else (a
 * `javascript:` URL from a hostile room) is dropped. */
export function safeLanUrl(url: unknown): string | null {
  if (typeof url !== "string" || url.length > 500) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Whether this band page has something to connect to: a hosted band link,
 * an online relay room, or (anywhere else) the slides computer serving it.
 * Only the website's `/live/` can be opened with none. */
export function bandPageHasLink(loc: Pick<Location, "hash" | "pathname"> = window.location): boolean {
  return hostedLink(loc) !== null || /^\/r\/[a-z0-9]+\/(band|leader)$/.test(loc.pathname);
}

/**
 * Where the socket lives: same origin normally; the band port in dev (served
 * by Vite); `/r/<room>/ws?k=<key>` on the online relay; the server's
 * `/band/v1/live` for a hosted room.
 */
export function bandSocketUrl(loc: Location = window.location): string {
  const hosted = hostedLink(loc);
  if (hosted) return `${hosted.server.replace(/^http/, "ws")}/band/v1/live`;
  const params = new URLSearchParams(loc.search);
  const devPort = params.get("bandPort");
  const proto = loc.protocol === "https:" ? "wss:" : "ws:";
  const room = /^\/r\/([a-z0-9]+)\/(band|leader)$/.exec(loc.pathname);
  if (room) return `${proto}//${loc.host}/r/${room[1]}/ws?k=${encodeURIComponent(params.get("k") ?? "")}`;
  return devPort ? `${proto}//${loc.hostname}:${devPort}/ws` : `${proto}//${loc.host}/ws`;
}

/**
 * The band link to hand to the next musician, from any band or leader page:
 * `/band` on the slides computer's server, `/r/<room>/band?k=<key>` on the
 * online relay. Never the leader link — that carries the PIN.
 */
export function bandInviteUrl(loc: Location = window.location): string {
  // A hosted band link is the invite (a leader link never shows this).
  if (hostedLink(loc)) return loc.href;
  const params = new URLSearchParams(loc.search);
  const room = /^\/r\/([a-z0-9]+)\/(band|leader)$/.exec(loc.pathname);
  if (room) return `${loc.origin}/r/${room[1]}/band?k=${encodeURIComponent(params.get("k") ?? "")}`;
  return `${loc.origin}/band`;
}

/** A signed-in member's way into an organization's live room (the band page
 * on the website): each connection needs a fresh one-use address. */
export interface MemberSource {
  /** Resolves to the socket address; rejects with `removed: true` when
   * the person can't join any more (signed out, no longer a member). */
  socketUrl: () => Promise<string>;
}

export function useBandConnection(role: "band" | "leader", pin: string | null, member?: MemberSource): BandConnection {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [setlist, setSetlist] = useState<BandSetlist | null>(null);
  const [position, setPosition] = useState<BandPosition | null>(null);
  const [jumpHold, setJumpHold] = useState<JumpHoldNotice | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [tapsFailed, setTapsFailed] = useState<readonly string[]>([]);
  const [blanking, setBlanking] = useState<boolean | null>(null);
  /** A tap went unanswered and nothing has come from the slides computer since. */
  const [quiet, setQuiet] = useState(false);
  const quietRef = useRef(false);
  /** The slides computer's own server has gone silent. */
  const [lagging, setLagging] = useState(false);
  /** Taps not over with yet: the last of each sort. */
  const taps = useRef<Taps>({});
  /** The ones "didn't go through" is about: they may turn out to have. */
  const failed = useRef<Taps>({});
  /** Taps waiting to be sent: no connection, or the slides computer's clock
   * isn't known yet, and undated one could land long after it was made. */
  const held = useRef<Tap[]>([]);
  const answers = useRef(false);
  const sendRef = useRef<(command: BandCommand, again?: boolean) => boolean>(() => false);
  const tapTimers = useRef<Partial<Record<Sort, ReturnType<typeof setTimeout>>>>({});
  const [adding, setAdding] = useState<Adding | null>(null);
  const clock = useRef(new HostClock());
  const [idle, setIdle] = useState(false);
  const [isLeader, setIsLeader] = useState(false);
  const [pinRejected, setPinRejected] = useState(false);
  const [tooManyTries, setTooManyTries] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [library, setLibrary] = useState<LibrarySong[] | null>(null);
  const [lanUrl, setLanUrl] = useState<string | null>(null);
  const [hostedLive, setHostedLive] = useState(false);
  const [linkRemoved, setLinkRemoved] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectNow = useRef<() => void>(() => undefined);

  const waitForTap = useCallback((sort: Sort, then: () => void, ms: number) => {
    clearTimeout(tapTimers.current[sort]);
    tapTimers.current[sort] = setTimeout(then, ms);
  }, []);
  const showTaps = useCallback(() => {
    setTapsFailed(Object.values(failed.current).filter((t) => t.sort !== "add").map(nameOf));
    const add = (taps.current.add ?? failed.current.add)?.command;
    setAdding(add?.kind === "add_song" ? { songId: add.songId, when: add.when, failed: !taps.current.add } : null);
  }, []);
  const dismissTapFailed = useCallback(() => {
    failed.current = {};
    showTaps();
  }, [showTaps]);
  /** The last tap of a sort is over with: done, or it didn't go through. */
  const settleTap = useCallback((sort: Sort, ok: boolean, unheard = false) => {
    clearTimeout(tapTimers.current[sort]);
    const tap = taps.current[sort];
    delete taps.current[sort];
    held.current = held.current.filter((t) => t !== tap);
    if (sort === "slide") setPicked(null);
    if (sort === "blank") setBlanking(null);
    if (ok || !tap) delete failed.current[sort];
    else failed.current[sort] = tap;
    showTaps();
    if (ok) return;
    if (unheard) {
      quietRef.current = true;
      setQuiet(true);
    }
  }, [showTaps]);
  const settleAll = useCallback(() => {
    for (const sort of ["slide", "blank", "add", "other"] as const) settleTap(sort, true);
    held.current = [];
  }, [settleTap]);
  const heardHost = useCallback(() => {
    if (!quietRef.current) return;
    quietRef.current = false;
    setQuiet(false);
  }, []);

  /** Put a command on the wire, dated by the slides computer's clock. */
  const transmit = useCallback((id: string, command: BandCommand, made: number) => {
    const msg: ClientMessage = { type: "command", command: { ...command, ask: { id, at: clock.current.at(made) } } };
    socketRef.current?.send(JSON.stringify(msg));
  }, []);
  const sendHeld = useCallback(() => {
    if (!clock.current.known || socketRef.current?.readyState !== WebSocket.OPEN) return;
    const now = steadyNow();
    for (const t of held.current.splice(0)) if (now - t.made < LATE_MS) transmit(t.id, t.command, t.made);
  }, [transmit]);

  useEffect(() => {
    let disposed = false;
    let attempt = 0;
    // Another PIN: the last one's answer isn't this one's.
    setStatus("connecting");
    setPinRejected(false);
    setTooManyTries(false);
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let pinger: ReturnType<typeof setInterval> | undefined;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let tickTimer: ReturnType<typeof setTimeout> | undefined;
    let ticks = false;
    // The newest snapshots shown: one overtaken on the way is dropped.
    let newest: { setlist: Stamp | null; position: BandPosition | null } = { setlist: null, position: null };
    // The leader's library can arrive in parts (the relay limits message size).
    let libraryParts: LibrarySong[][] = [];

    const armWatchdog = (sock: WebSocket) => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => sock.close(), SILENCE_LIMIT_MS);
    };

    // A socket we've moved on from. Browsers deliver `close` asynchronously,
    // so without this a replaced socket's late `onclose` scheduled yet another
    // connection, and the one in between was left open for good: a second
    // live socket per wake, double state updates, an extra device on the
    // operator's count, and the watchdog re-armed for the wrong socket.
    const retire = (sock: WebSocket | null) => {
      if (!sock) return;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onclose = null;
      sock.onerror = null;
      sock.close();
    };

    const connect = () => {
      if (disposed) return;
      clearTimeout(retryTimer);
      if (!member) {
        openSocket(null);
        return;
      }
      member.socketUrl().then(
        (url) => {
          if (!disposed) openSocket(url);
        },
        (err: unknown) => {
          if (disposed) return;
          if ((err as { removed?: boolean })?.removed) setLinkRemoved(true);
          else scheduleRetry();
        },
      );
    };

    const openSocket = (memberUrl: string | null) => {
      let sock: WebSocket;
      try {
        const hosted = hostedLink();
        // The band link's token goes as a subprotocol: browsers can't set
        // headers on a WebSocket, and this keeps it out of the URL.
        sock = memberUrl
          ? new WebSocket(memberUrl)
          : hosted
            ? new WebSocket(bandSocketUrl(), ["csb", hosted.token])
            : new WebSocket(bandSocketUrl());
      } catch {
        scheduleRetry();
        return;
      }
      socketRef.current = sock;
      armWatchdog(sock);

      // An online room greets each socket with the last snapshots it kept, the
      // slides computer there or not. Sent again after that, they're from it.
      const greeted = { setlist: false, position: false };
      const fromHost = (kind: keyof typeof greeted, data: Stamp) => {
        if (greeted[kind] || isNews(data, newest[kind])) heardHost();
        greeted[kind] = true;
      };

      let opened = false;
      sock.onopen = () => {
        if (socketRef.current !== sock) return;
        opened = true;
        attempt = 0;
        clock.current = new HostClock();
        setStatus("live");
        clearInterval(pinger);
        pinger = setInterval(() => {
          if (sock.readyState === WebSocket.OPEN) sock.send("ping");
        }, PING_EVERY_MS);
        // In a hosted room the link decides: ask for leader controls and the
        // room grants them to a leader link.
        const hello: ClientMessage = memberUrl || hostedLink()
          ? { type: "hello", role: "leader", jumps: true }
          : role === "leader" && pin
            ? { type: "hello", role, pin, jumps: true }
            : { type: "hello", role: "band" };
        sock.send(JSON.stringify(hello));
      };
      sock.onmessage = (ev) => {
        if (socketRef.current !== sock) return;
        armWatchdog(sock);
        if (ev.data === "pong") return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerMessage;
        } catch {
          return;
        }
        // Only the slides computer's own server ticks; a room online can't
        // tell that it has gone without costing something all service long.
        ticks ||= msg.type === "tick";
        if (ticks) {
          setLagging(false);
          clearTimeout(tickTimer);
          tickTimer = setTimeout(() => setLagging(true), TICKS_MISSED_MS);
        }
        switch (msg.type) {
          // Slides arriving means the slides computer is back: drop any
          // "isn't connected right now" left from before.
          case "setlist":
            if (isOlder(msg.data, newest.setlist)) break;
            fromHost("setlist", msg.data);
            newest.setlist = msg.data;
            answers.current = msg.data.service !== undefined;
            setSetlist(msg.data);
            setIdle(false);
            setLastError(null);
            break;
          case "position": {
            if (isOlder(msg.data, newest.position)) break;
            fromHost("position", msg.data);
            // Someone has moved on: "Tap again" would pull the room back.
            if (newest.position) {
              const { itemId, slideIdx, blankMode } = newest.position;
              if (itemId !== msg.data.itemId || slideIdx !== msg.data.slideIdx) delete failed.current.slide;
              if (blankMode !== msg.data.blankMode) delete failed.current.blank;
              showTaps();
            }
            newest.position = msg.data;
            setPosition(msg.data);
            for (const tap of Object.values({ ...failed.current, ...taps.current })) {
              if (shows(tap, msg.data)) settleTap(tap.sort, true);
            }
            setIdle(false);
            setLastError(null);
            break;
          }
          case "jump_hold": {
            heardHost();
            setJumpHold(msg.data);
            // Should the word that it's settled get lost.
            clearTimeout(holdTimer);
            if (msg.data) holdTimer = setTimeout(() => setJumpHold(null), msg.data.durationMs + 2000);
            break;
          }
          case "answer": {
            heardHost();
            const now = steadyNow();
            // Called late: its clock isn't what this page thought. A tap made
            // just now goes again, dated right.
            const wrong = msg.data.why === "late";
            if (wrong) clock.current = new HostClock();
            clock.current.heard(msg.data.now, now);
            sendHeld();
            const turnedOut = withId(failed.current, msg.data.id);
            if (turnedOut && msg.data.ok && !msg.data.taken) settleTap(turnedOut.sort, true);
            const tap = withId(taps.current, msg.data.id);
            if (!tap) break;
            if (wrong && !tap.again && now - tap.made < LATE_MS / 2) {
              sendRef.current(tap.command, true);
              break;
            }
            if (msg.data.taken) {
              waitForTap(tap.sort, () => settleTap(tap.sort, false, true), TAKEN_WAIT_MS);
              break;
            }
            // Outdone by someone's newer move: what's on screen says so.
            if (!msg.data.ok) settleTap(tap.sort, msg.data.why === "newer");
            // Done: the mark goes as the slide shows, or after a while if
            // someone else has moved on already.
            else if (tap.target && !(newest.position && shows(tap, newest.position))) {
              waitForTap(tap.sort, () => settleTap(tap.sort, true), TAP_WAIT_MS);
            } else settleTap(tap.sort, true);
            break;
          }
          case "idle":
            newest = { setlist: null, position: null };
            settleAll();
            setIdle(true);
            setJumpHold(null);
            setSetlist(null);
            setPosition(null);
            break;
          case "welcome":
            setIsLeader(msg.role === "leader");
            setPinRejected(Boolean(msg.pinRejected));
            setTooManyTries(Boolean(msg.tooManyTries));
            break;
          case "error":
            setLastError(msg.message);
            break;
          case "lan":
            setLanUrl(safeLanUrl(msg.url));
            break;
          case "hosted":
            setHostedLive(msg.live);
            break;
          case "library": {
            const parts = msg.parts ?? 1;
            const part = msg.part ?? 0;
            if (part === 0) libraryParts = [];
            libraryParts[part] = msg.data;
            if (libraryParts.filter(Boolean).length === parts) setLibrary(libraryParts.flat());
            break;
          }
        }
      };
      sock.onclose = (ev) => {
        // Only the current socket's death means "reconnect".
        if (socketRef.current !== sock) return;
        clearTimeout(watchdog);
        clearInterval(pinger);
        clearTimeout(tickTimer);
        ticks = false;
        setLagging(false);
        socketRef.current = null;
        // Dropped: the slides computer goes ahead without us.
        setJumpHold(null);
        if (disposed) return;
        setStatus("reconnecting");
        // A hosted room drops a removed link (4001) and refuses it at the
        // door after that. Ask once, then stop rather than retry forever.
        const hosted = hostedLink();
        if (hosted && (ev.code === 4001 || !opened)) {
          void bandLinkRefused(hosted).then((refused) => {
            if (disposed) return;
            if (refused) setLinkRemoved(true);
            else scheduleRetry();
          });
          return;
        }
        scheduleRetry();
      };
      // Close once: closing a socket that never opened can fire `error` again
      // straight away in some engines, recursing.
      sock.onerror = () => {
        sock.onerror = null;
        if (sock.readyState !== WebSocket.CLOSED) sock.close();
      };
    };

    const scheduleRetry = () => {
      if (disposed) return;
      const delay = Math.min(5000, 400 * 2 ** attempt);
      attempt += 1;
      retryTimer = setTimeout(connect, delay);
    };

    reconnectNow.current = () => {
      const sock = socketRef.current;
      if (!sock || sock.readyState !== WebSocket.OPEN) {
        attempt = 0;
        socketRef.current = null;
        retire(sock);
        connect();
      }
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") reconnectNow.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);

    connect();
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      clearTimeout(watchdog);
      clearTimeout(holdTimer);
      clearTimeout(tickTimer);
      for (const t of Object.values(tapTimers.current)) clearTimeout(t);
      clearInterval(pinger);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
      const last = socketRef.current;
      socketRef.current = null;
      retire(last);
    };
  }, [role, pin, member, settleTap, settleAll, waitForTap, heardHost, sendHeld, showTaps]);

  const send = useCallback(
    (command: BandCommand, again = false) => {
      const now = steadyNow();
      const open = socketRef.current?.readyState === WebSocket.OPEN;
      if (command.kind === "clock") {
        if (open) transmit(ulid(), command, now);
        return open;
      }
      const target =
        command.kind === "go_to_slide"
          ? { itemId: command.itemId, slideIdx: command.slideIdx }
          : command.kind === "go_to_song"
            ? { itemId: command.itemId }
            : null;
      const blank = command.kind === "set_blank" ? command.on : null;
      const sort: Sort = target ? "slide" : blank !== null ? "blank" : command.kind === "add_song" ? "add" : "other";
      const before = taps.current[sort];
      if (sort === "slide" || sort === "blank") held.current = held.current.filter((t) => t !== before);
      const tap: Tap = { id: ulid(), sort, command, made: now, again, target, blank };
      taps.current[sort] = tap;
      // They've read it, and gone on.
      if (again) delete failed.current[sort];
      else failed.current = {};
      showTaps();
      if (target) setPicked(target);
      if (blank !== null) setBlanking(blank);
      // One too old to answer: a dropped connection is all there is to go by.
      if (!open && !answers.current) {
        settleTap(sort, false, true);
        return false;
      }
      if (answers.current && !(open && clock.current.known)) {
        held.current.push(tap);
        if (open) transmit(ulid(), { kind: "clock" }, now);
      } else transmit(tap.id, command, now);
      // An older slides computer doesn't answer: the mark goes, and nothing is said.
      waitForTap(sort, () => settleTap(sort, !answers.current, answers.current), TAP_WAIT_MS);
      return true;
    },
    [settleTap, waitForTap, showTaps, transmit],
  );

  sendRef.current = send;

  // Learn the slides computer's clock, so a tap held up on the way can be
  // told from a new one. One that doesn't stamp its messages is too old to answer.
  const service = setlist?.service;
  useEffect(() => {
    clock.current = new HostClock();
  }, [service]);
  useEffect(() => {
    if (!isLeader || !service || status !== "live") return;
    let tries = 0;
    const ask = () => {
      if (tries++ >= 5 || (tries > 1 && clock.current.known)) return clearInterval(timer);
      send({ kind: "clock" });
    };
    const timer = setInterval(ask, 2000);
    ask();
    return () => clearInterval(timer);
  }, [isLeader, service, status, send]);
  // Out of reach: keep asking, so the page knows when it's back.
  useEffect(() => {
    if (!quiet || status !== "live") return;
    let wait = ASK_EVERY_MS.first;
    const again = () => {
      send({ kind: "clock" });
      wait = Math.min(wait * 1.5, ASK_EVERY_MS.last);
      timer = setTimeout(again, wait);
    };
    let timer = setTimeout(again, wait);
    return () => clearTimeout(timer);
  }, [quiet, status, send]);

  const requestLibrary = useCallback(() => {
    const sock = socketRef.current;
    if (!sock || sock.readyState !== WebSocket.OPEN) return;
    const msg: ClientMessage = { type: "library_request" };
    sock.send(JSON.stringify(msg));
  }, []);

  return {
    // Unanswered counts as not connected, whatever the socket says.
    status: (quiet || lagging) && status === "live" ? "connecting" : status,
    lanUrl,
    hostedLive,
    linkRemoved,
    setlist,
    position,
    picked,
    blanking,
    tapsFailed,
    adding,
    unanswered: quiet && status === "live",
    dismissTapFailed,
    idle,
    isLeader,
    pinRejected,
    tooManyTries,
    lastError,
    send,
    library,
    requestLibrary,
    jumpHold,
  };
}
