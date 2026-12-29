/**
 * A practice that's followed: the microphone's sound goes up, and where the
 * singing has got to comes back (docs/roadmap/PRACTICE_LISTENING.md; the
 * messages are in speech-server/README.md).
 *
 * A dropped connection is opened again by itself, from the same place, with
 * the microphone left open. It turns itself off only when trying again won't
 * help: no microphone, no longer a member, today's allowance used up.
 */

import type { FlowTrack } from "@/lib/presentation/flow";
import { openMic, PCM_RATE, type OpenMic } from "@/lib/practice/pcm";

export type ListenState = "off" | "starting" | "listening" | "reconnecting";

export interface PracticeSong {
  title: string;
  /** Each slide's words, as `tokenize` splits them. */
  slides: string[][];
  /** `verse:1`, one for each slide. */
  sections: string[];
  /** How often its chart writes each chord, in the chart's own key
   * (`chordCounts`); absent without a chart. */
  chords?: number[];
}

/** The key being played: semitones up from the song's chart, 0 to 11. */
export interface HeardKey {
  item: number;
  shift: number;
}

export interface ListenerOptions {
  /** A fresh, one-use address to connect to. */
  address: () => Promise<string>;
  songs: PracticeSong[];
  /** The song and slide to start from. */
  at: [number, number];
  /** `problem`: why it turned itself off. */
  onState: (state: ListenState, problem: string | null) => void;
  /** Where the singing is, and how fast it's moving; null when that's not known. */
  onTrack: (track: FlowTrack | null) => void;
  /** Whether words are being heard: false a few seconds after they stop. */
  onWords?: (on: boolean) => void;
  /** The key being played, once it's sure. */
  onKey?: (key: HeardKey) => void;
  /** This connection's practice is being recorded (only the accounts of the
   * people who build this): say so on screen until it isn't listening. */
  onRecorded?: () => void;
  random?: () => number;
}

/** Sound waiting to go up past this much: the connection isn't really there. */
const STALLED_BYTES = 4 * PCM_RATE * 2;
const RETRY_MS = [500, 1_000, 2_000, 4_000, 8_000];
/** What the app did goes up this often, in messages of about this many
 * characters: the server takes 20,000. */
const LOG_MS = 1_000;
const LOG_CHARS = 16_000;
/** The server's longest word. */
const MAX_WORD = 60;

/** Closes that trying again won't change. */
const FINAL: Record<number, string> = {
  1008: "Can't follow this song.",
  4401: "Listening isn't available now.",
  4402: "Listening isn't available now.",
  4408: "Listening stopped after three hours.",
  4410: "Nothing heard for a while, so listening stopped.",
  4429: "Too many people are practising now. Try again soon.",
};

/** Why a 4429 came, when this person's newer connection took the place. */
const MOVED = "practising somewhere else";

/** What to say when the microphone doesn't open. */
export function micProblem(err: unknown): string {
  const name = err instanceof Error || err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "Allow the microphone, then tap Listen again.";
  if (name === "NotFoundError") return "No microphone found.";
  if (name === "NotReadableError") return "Another app is using the microphone.";
  return "Couldn't open the microphone.";
}

export class PracticeListener {
  private state: ListenState = "off";
  private mic: OpenMic | null = null;
  private ws: WebSocket | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  private stopped = false;
  private songs: PracticeSong[];
  private at: [number, number];
  /** Another song was opened before it was listening: not told of it yet. */
  private moved = false;
  /** The server said it's recording this connection. */
  private recorded = false;
  /** Events waiting to go up, as JSON. */
  private events: string[] = [];
  private logTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly o: ListenerOptions) {
    this.songs = o.songs;
    this.at = o.at;
  }

  /** Call it in the tap itself: a browser opens a microphone's sound only then. */
  async start(): Promise<void> {
    this.set("starting");
    try {
      const mic = await openMic(
        (pcm) => this.sound(pcm),
        () => this.off("The microphone stopped."),
      );
      if (this.stopped) return mic.close();
      this.mic = mic;
    } catch (err) {
      return this.off(micProblem(err));
    }
    window.addEventListener("online", this.now);
    document.addEventListener("visibilitychange", this.now);
    await this.connect();
  }

  stop(): void {
    this.off(null);
  }

  /** The person opened another song by hand. */
  here(item: number, slide: number): void {
    this.at = [item, slide];
    if (this.state === "listening") this.sayWhere();
    else this.moved = true;
  }

  /** Something the app did, for a practice that's being recorded; dropped
   * from any other. */
  log(event: object): void {
    if (!this.recorded) return;
    const text = JSON.stringify({ ...event, at: Date.now() });
    if (this.events.reduce((n, e) => n + e.length + 1, text.length) > LOG_CHARS) this.sendLog();
    this.events.push(text);
    this.logTimer ??= setTimeout(() => this.sendLog(), LOG_MS);
  }

  private sendLog(): void {
    if (this.logTimer) clearTimeout(this.logTimer);
    this.logTimer = null;
    const events = this.events.splice(0);
    const ws = this.ws;
    // The sound comes first: with a second of it waiting, these are let go.
    if (!events.length || ws?.readyState !== WebSocket.OPEN || ws.bufferedAmount > PCM_RATE * 2) return;
    ws.send(`{"type":"log","events":[${events.join(",")}]}`);
  }

  private sayWhere(): void {
    this.moved = false;
    this.ws?.send(JSON.stringify({ type: "here", item: this.at[0], slide: this.at[1] }));
  }

  /** The songs changed (an edit came in): begin again with them, from the same
   * place unless it's this song's words that changed. */
  replace(songs: PracticeSong[], item: number): void {
    const same = JSON.stringify(this.songs[this.at[0]]?.slides) === JSON.stringify(songs[item]?.slides);
    this.songs = songs;
    this.at = [item, same ? this.at[1] : 0];
    if (this.ws) this.dropped();
  }

  private set(state: ListenState, problem: string | null = null): void {
    this.state = state;
    this.o.onState(state, problem);
  }

  private off(problem: string | null): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    window.removeEventListener("online", this.now);
    document.removeEventListener("visibilitychange", this.now);
    this.letGo(true);
    this.mic?.close();
    this.mic = null;
    this.o.onTrack(null);
    this.set("off", problem);
  }

  private letGo(end = false): void {
    this.sendLog();
    this.recorded = false;
    const ws = this.ws;
    this.ws = null;
    this.o.onWords?.(false);
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try {
      if (end && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "end" }));
      ws.close();
    } catch {
      // It was never open.
    }
  }

  /** Back in reach (online again, the page back in view): don't sit out the wait. */
  private now = (): void => {
    if (!this.retry || document.visibilityState === "hidden") return;
    clearTimeout(this.retry);
    this.retry = null;
    void this.connect();
  };

  private async connect(): Promise<void> {
    let url: string;
    try {
      url = await this.o.address();
    } catch (err) {
      if (this.stopped) return;
      const status = (err as { status?: number } | null)?.status;
      const removed = (err as { removed?: boolean } | null)?.removed;
      // The server's own answer (not a member, not on the plan, used up) stands.
      if (removed || (status && status >= 400 && status < 500 && status !== 408)) {
        return this.off(status === 429 && err instanceof Error ? err.message : "Listening isn't available now.");
      }
      return this.dropped();
    }
    if (this.stopped) return;
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.moved = false;
      ws.send(
        JSON.stringify({
          type: "start",
          at: this.at,
          // Without it the server never records: an older app couldn't say so.
          shows_recorded: true,
          songs: this.songs.map((s) => ({ ...s, slides: s.slides.map((w) => w.map((x) => x.slice(0, MAX_WORD))) })),
        }),
      );
    };
    ws.onmessage = (e) => this.heard(String(e.data));
    ws.onclose = (e) => {
      const final = e.code === 4429 && e.reason === MOVED ? "Listening moved to your other device." : FINAL[e.code];
      if (final) this.off(final);
      else this.dropped();
    };
  }

  private heard(raw: string): void {
    const m = JSON.parse(raw) as {
      type: string;
      item: number;
      slide: number;
      word: number;
      rate: number;
      correction: number;
      settle: number;
      limit: number;
      jump: boolean;
      on: boolean;
      shift: number;
    };
    if (m.type === "listening") {
      this.tries = 0;
      this.set("listening");
      if (this.moved) this.sayWhere();
    } else if (m.type === "recorded") {
      this.recorded = true;
      this.log({
        type: "client",
        version: import.meta.env.VITE_APP_VERSION ?? "dev",
        userAgent: navigator.userAgent,
        screen: [window.screen.width, window.screen.height],
        pixelRatio: window.devicePixelRatio,
      });
      this.o.onRecorded?.();
    } else if (m.type === "at") this.at = [m.item, m.slide];
    else if (m.type === "words") this.o.onWords?.(m.on);
    else if (m.type === "key") this.o.onKey?.({ item: m.item, shift: m.shift });
    else if (m.type === "track") {
      this.log({ type: "track", item: m.item, word: m.word });
      this.o.onTrack({
        itemIdx: m.item,
        word: m.word,
        rateWps: m.rate,
        correction: m.correction,
        settleSeconds: m.settle,
        limit: m.limit,
        jump: m.jump,
        receivedAtMs: Date.now(),
      });
    }
  }

  private sound(pcm: ArrayBuffer): void {
    if (this.state !== "listening" || !this.ws) return;
    // A phone that lost its signal can hold a socket that still looks open.
    if (this.ws.bufferedAmount > STALLED_BYTES) this.dropped();
    else this.ws.send(pcm);
  }

  private dropped(): void {
    if (this.stopped) return;
    this.letGo();
    this.o.onTrack(null);
    if (this.state === "listening") this.set("reconnecting");
    const wait = RETRY_MS[Math.min(this.tries++, RETRY_MS.length - 1)]!;
    // Never started: after a few tries it's not a blip, so say it isn't on.
    if (this.state === "starting" && this.tries > 1) this.set("reconnecting");
    if (this.retry) clearTimeout(this.retry);
    this.retry = setTimeout(
      () => {
        this.retry = null;
        void this.connect();
      },
      wait * (0.8 + 0.4 * (this.o.random ?? Math.random)()),
    );
  }
}
