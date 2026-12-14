/**
 * Ask's kept thread and what it remembers, on this device only
 * (docs/roadmap/ASSISTANT_NEXT.md, sections 1 and 3).
 *
 * One continuous thread per person per library, kept forever: no sessions,
 * no list of chats. Each request is one turn: what was asked, the reply, and
 * the steps it took (with what undoes them). The model is sent the last few
 * turns' words and step lines, never old tool output, and searches the rest
 * with `search_history`.
 *
 * Memories are short notes the model keeps with `remember` and drops with
 * `forget`, shown in Account with a delete for each. Nothing here leaves
 * the device except as part of a request to the model. The web app deletes
 * it all on sign-out (`clearAllLibraries`): church computers are shared.
 */

import { browserPersist, memoryPersist, type Persist } from "@/library/web/persist";

/** Something the assistant changed, to show with a link. */
export interface Step {
  /** "Made a service". */
  title: string;
  /** What it was about, when the tool said: "Sunday 6 December". */
  name?: string;
  link?: { kind: "service" | "song"; id: string };
}

/** What takes back one request's changes: the tool layer's own records,
 * handed back as they came (`AssistantBackend.undo`). */
export interface UndoGroup {
  records: unknown[];
  /** Undone already: what it said. */
  undone?: string;
}

export interface Turn {
  id: string;
  /** Unix milliseconds the request was made. */
  at: number;
  asked: string;
  /** Names of what came with it (photos, song files). */
  files?: string[];
  reply: string;
  steps: Step[];
  failed?: boolean;
  undo?: UndoGroup;
}

export type MemoryScope = "organization" | "me";

export interface Memory {
  id: string;
  note: string;
  scope: MemoryScope;
  /** Unix milliseconds it was saved or last changed. */
  at: number;
}

/** Notes kept at most: they all go in every request. */
export const MAX_MEMORIES = 40;
/** A note's length, at most. */
export const MAX_NOTE_CHARS = 200;
/** How much of the thread goes with each request, in characters (about
 * 7,000 tokens). */
const HISTORY_CHARS = 28_000;
/** A gap this long between turns is written in ("— 4 days later —"). */
const GAP_MS = 6 * 3_600_000;

const DB_PREFIX = "church-slides.ask.";

/** The database for one thread: `key` names the person and library. */
export function askDbName(key: string): string {
  return `${DB_PREFIX}${key}`;
}

/** Every Ask database name starts with this (signing out deletes them). */
export const ASK_DB_PREFIX = DB_PREFIX;

const listeners = new Set<() => void>();

/** A change to any thread or memory list, for screens showing them. */
export function onThreadChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(): void {
  listeners.forEach((l) => l());
}

function newId(prefix: string): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}`;
}

export class Thread {
  private loaded: Promise<void> | null = null;
  private turnList: Turn[] = [];
  private memoryList: Memory[] = [];

  constructor(private persist: Promise<Persist>) {}

  /** The thread kept in this browser or app for `key`. */
  static open(key: string): Thread {
    return new Thread(browserPersist(askDbName(key)));
  }

  /** A thread kept only in memory (tests, storage turned off). */
  static inMemory(): Thread {
    return new Thread(Promise.resolve(memoryPersist()));
  }

  private load(): Promise<void> {
    return (this.loaded ??= this.persist.then(async (p) => {
      const turns: Turn[] = [];
      const memories: Memory[] = [];
      for (const [k, v] of await p.load()) {
        if (k.startsWith("turn:")) turns.push(v as Turn);
        else if (k.startsWith("memory:")) memories.push(v as Memory);
      }
      this.turnList = turns.sort((a, b) => a.at - b.at);
      this.memoryList = memories.sort((a, b) => a.at - b.at);
    }));
  }

  async turns(): Promise<Turn[]> {
    await this.load();
    return [...this.turnList];
  }

  async memories(): Promise<Memory[]> {
    await this.load();
    return [...this.memoryList];
  }

  /** Keep a finished request. */
  async add(turn: Omit<Turn, "id"> & { id?: string }): Promise<Turn> {
    await this.load();
    const t: Turn = { ...turn, id: turn.id ?? newId("turn") };
    this.turnList.push(t);
    await (await this.persist).put([[`turn:${t.id}`, t]]);
    changed();
    return t;
  }

  /** Change a kept turn (its undo, once undone). */
  async update(id: string, patch: Partial<Omit<Turn, "id">>): Promise<void> {
    await this.load();
    const i = this.turnList.findIndex((t) => t.id === id);
    if (i < 0) return;
    const t = { ...this.turnList[i]!, ...patch };
    this.turnList[i] = t;
    await (await this.persist).put([[`turn:${id}`, t]]);
    changed();
  }

  /** Save a note, or change the one it `replaces`. Throws a message for the
   * model when it can't. */
  async remember(note: string, scope: MemoryScope, replaces?: string): Promise<Memory> {
    await this.load();
    const text = note.trim().replace(/\s+/g, " ");
    if (!text) throw new Error("The note is empty.");
    if (text.length > MAX_NOTE_CHARS) throw new Error(`Keep a note under ${MAX_NOTE_CHARS} characters.`);
    const old = replaces ? this.memoryList.find((m) => m.id === replaces) : undefined;
    if (replaces && !old) throw new Error(`There's no note ${replaces}.`);
    // The same note again changes nothing.
    const same = this.memoryList.find((m) => m.note.toLowerCase() === text.toLowerCase() && m.scope === scope);
    if (same && !old) return same;
    if (!old && this.memoryList.length >= MAX_MEMORIES) {
      throw new Error(`Memory is full (${MAX_MEMORIES} notes). Merge this into a note it belongs with (replaces), or forget one first.`);
    }
    const m: Memory = { id: old?.id ?? newId("note"), note: text, scope, at: Date.now() };
    this.memoryList = [...this.memoryList.filter((x) => x.id !== m.id), m];
    await (await this.persist).put([[`memory:${m.id}`, m]]);
    changed();
    return m;
  }

  /** Drop a note. Resolves with what it said, or null when there's none. */
  async forget(id: string): Promise<Memory | null> {
    await this.load();
    const m = this.memoryList.find((x) => x.id === id);
    if (!m) return null;
    this.memoryList = this.memoryList.filter((x) => x.id !== id);
    await (await this.persist).put([[`memory:${id}`, null]]);
    changed();
    return m;
  }

  /** Earlier turns that mention every word of `query`, newest first. */
  async search(query: string, limit = 8): Promise<Turn[]> {
    await this.load();
    const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
    if (!words.length) return [];
    const text = (t: Turn) => [t.asked, t.reply, ...t.steps.map((s) => `${s.title} ${s.name ?? ""}`), ...(t.files ?? [])].join(" ").toLowerCase();
    return this.turnList
      .filter((t) => {
        const all = text(t);
        return words.every((w) => all.includes(w));
      })
      .reverse()
      .slice(0, limit);
  }
}

/** How a step reads to the model: "Made a service: Sunday 6 Dec". */
export function stepLine(s: Step): string {
  return s.name ? `${s.title}: ${s.name}` : s.title;
}

/** "Sat 5 Dec, 10:02". */
function when(at: number): string {
  return new Date(at).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** "4 days later", "3 hours later". */
export function gapWords(ms: number): string {
  const hours = Math.round(ms / 3_600_000);
  if (hours < 20) return `${hours} hour${hours === 1 ? "" : "s"} later`;
  const days = Math.round(ms / 86_400_000);
  if (days < 14) return `${days} day${days === 1 ? "" : "s"} later`;
  const weeks = Math.round(days / 7);
  if (weeks < 9) return `${weeks} weeks later`;
  return `${Math.round(days / 30)} months later`;
}

export type HistoryMessage = { role: "user"; content: string } | { role: "assistant"; content: string };

/** The most recent turns that fit, as messages: the words and step lines
 * only, with long gaps written in. `now` puts a gap before the new request. */
export function historyMessages(turns: readonly Turn[], now: number): { messages: HistoryMessage[]; gapBefore: string | null } {
  const picked: Turn[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]!;
    const size = t.asked.length + t.reply.length + t.steps.reduce((n, s) => n + stepLine(s).length + 3, 0) + 60;
    if (used + size > HISTORY_CHARS && picked.length) break;
    used += size;
    picked.unshift(t);
  }
  const messages: HistoryMessage[] = [];
  picked.forEach((t, i) => {
    const prev = i > 0 ? picked[i - 1]!.at : null;
    const gap = prev !== null && t.at - prev >= GAP_MS ? `— ${gapWords(t.at - prev)} —\n` : "";
    const files = t.files?.length ? `\n(Attached: ${t.files.join(", ")})` : "";
    messages.push({ role: "user", content: `${gap}[${when(t.at)}] ${t.asked || "(A photo.)"}${files}` });
    const steps = t.steps.length ? `${t.steps.map(stepLine).join(" · ")}${t.undo?.undone ? " (later undone)" : ""}\n` : "";
    messages.push({ role: "assistant", content: `${steps}${t.reply}` });
  });
  const last = turns[turns.length - 1];
  const gapBefore = last && now - last.at >= GAP_MS ? `— ${gapWords(now - last.at)} —` : null;
  return { messages, gapBefore };
}

/** The memory block for the prompt. */
export function memoryBlock(memories: readonly Memory[]): string {
  if (!memories.length) return "<memory>\nNothing remembered yet.\n</memory>";
  const lines = memories.map((m) => `- ${m.id} (${m.scope}): ${m.note}`);
  return `<memory>\nWhat you've remembered (id, about, note):\n${lines.join("\n")}\n</memory>`;
}
