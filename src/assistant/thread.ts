/**
 * Ask's kept thread and what it remembers, on this device only
 * (docs/roadmap/ASSISTANT_NEXT.md, sections 1 and 3).
 *
 * One continuous thread per person per library, kept (past 50 MB on a
 * device, the oldest requests go): no sessions,
 * no list of chats. Each request is one turn: what was asked, the reply, and
 * the steps it took (with what undoes them). The model is sent the last few
 * turns' words and step lines, never old tool output, and searches the rest
 * with `search_history`.
 *
 * Memories are short notes the model keeps with `remember` and drops with
 * `forget`, shown in Account with a delete for each. Nothing here leaves
 * the device except as part of a request to the model. Signing out keeps
 * it: it's per person, so whoever signs in next doesn't see it. "Delete all
 * my data" removes it.
 */

import type { LineChange } from "@/assistant/lyrics";
import { browserPersist, memoryPersist, type Persist } from "@/library/web/persist";

/** Something the assistant changed, to show with a link. */
export interface Step {
  /** "Made a service". */
  title: string;
  /** What it was about, when the tool said: "Sunday 6 December". */
  name?: string;
  /** What it opens: the service or song, or Ask's notes in Account. */
  link?: { kind: "service" | "song"; id: string } | { kind: "notes"; id?: string };
  /** What an edit to a song's words changed, to look over. */
  changes?: LineChange[];
  /** It didn't happen ("Couldn't read"): said, but not ticked. */
  failed?: boolean;
  /** Undo doesn't take it back (an import, a delete). */
  keeps?: boolean;
  /** What about it changed: "took off Vision". */
  detail?: string;
  /** Not a change: a question Ask put (`title`) and the answer (`name`). */
  answer?: boolean;
  /** Worth a look: never folded away in a long list. */
  look?: boolean;
}

/** How far a long job got, kept with its request so "carry on" can. */
export interface Plan {
  /** "Checking songs". */
  doing: string;
  done: number;
  total: number;
  /** What's not reached yet (song ids or titles). */
  left: string[];
  /** Taken up again, and nothing more came of it: not offered any more. */
  over?: boolean;
}

export const unfinished = (p: Plan | undefined): p is Plan => !!p && !p.over && (p.left.length > 0 || p.done < p.total);

/** How many are still to do. */
export const stillToDo = (p: Plan): number => Math.max(p.left.length, p.total - p.done);

/** Requests after which a job left unfinished isn't brought up any more. */
const PLAN_TURNS = 5;

/** The job "carry on" means: the latest one, if it's unfinished, even with a
 * question or two asked since. */
export function openPlan(turns: readonly Turn[]): Plan | null {
  const recent = [...turns].slice(-PLAN_TURNS).reverse();
  const t = recent.find((x) => x.plan);
  // (Some of the job's changes taken back since, however far back: the same.)
  if (t && [...sameJob(turns, t), ...recent.filter((x) => x.plan)].some((x) => x.undo?.undone && x.undo.result !== "none" && (x.undo.undoneAt ?? 0) > t.at)) return null;
  // (Taken back whole: its count is no longer true. Ask afresh.)
  if (t?.undo?.result === "all") return null;
  return unfinished(t?.plan) ? t!.plan! : null;
}

/** The requests one job ran over, from the one that started it. */
function sameJob(turns: readonly Turn[], last: Turn): Turn[] {
  const job: Turn[] = [];
  for (let i = turns.indexOf(last); i >= 0; i--) {
    const t = turns[i]!;
    if (!t.plan) continue;
    job.push(t);
    if (!carriesOn(t.asked)) break;
  }
  return job;
}

/** "Carry on": the button's words, or the same typed. */
export const carriesOn = (asked: string): boolean => /^\s*(?:please\s+)?(?:carry on|continue|keep going|go on)\b/i.test(asked);

/** The words that started the job "carry on" means. */
export function startedWith(turns: readonly Turn[]): string {
  const job = [...turns].reverse().find((t) => t.plan && !carriesOn(t.asked));
  return job?.asked ?? "";
}

/** What to keep as a request's plan. Taken up again and failed or stopped,
 * the job is still there to carry on with; finished with as much left as
 * before, it isn't offered again. */
export function planAfter(before: Plan | null, reached: Plan | undefined, ended: "done" | "cut", steps: readonly Step[] = []): Plan | undefined {
  // Cut short, or replied, before it was counted: what was done since comes off.
  if ((ended === "cut" || !reached) && (reached ?? before)) {
    const p = (reached ?? before)!;
    const did = new Set(steps.flatMap((s) => (s.failed || s.answer ? [] : [s.link?.id, s.name])));
    const left = p.left.filter((x) => !did.has(x));
    // (`left` may name only some of what's left: what came off it is what counts.)
    if (left.length < p.left.length) return { ...p, left, done: Math.min(p.total, p.done + p.left.length - left.length) };
    return ended === "cut" ? p : { ...p, over: true };
  }
  if (!before || !reached) return reached;
  return unfinished(reached) && stillToDo(reached) >= stillToDo(before) ? { ...reached, over: true } : reached;
}

/** What takes back one request's changes: the tool layer's own records,
 * handed back as they came (`AssistantBackend.undo`). */
export interface UndoGroup {
  /** What takes the changes back; emptied once used or past UNDO_FOR_MS. */
  records: unknown[];
  /** Undone already: what it said. */
  undone?: string;
  /** How far it went: only "all" shows the changes as taken back. */
  result?: "all" | "some" | "none";
  /** When it was undone. */
  undoneAt?: number;
  /** What it left, when it went part way: "Sunday 6 Dec (changed since)". */
  skipped?: string[];
  /** The last try left everything (changed since): what it said. Undo stays,
   * to try again. */
  refused?: string;
}

/** One record per thing changed: the oldest "before", the newest "after",
 * at the place it was first changed. Only where each change follows straight
 * on from the last: if something else changed it in between (the person, or
 * another computer), the records stay apart, so undo sees that and leaves it.
 * What this device changed (sheets' chords) and what the tools did aren't
 * joined across each other either: they're undone in turns, newest first. */
export function mergeUndo(records: readonly unknown[]): unknown[] {
  const out: Record<string, unknown>[] = [];
  const at = new Map<string, number>();
  for (const r of records) {
    const rec = r as Record<string, unknown> | null;
    if (!rec || typeof rec !== "object") continue;
    const key = `${String(rec.library ?? "")}|${String(rec.type)}|${String(rec.id)}`;
    const i = at.get(key);
    const last = i === undefined ? undefined : out[i]!;
    // The server says which change it built on; the desktop hands the records.
    const mine = rec.type === "ask_chart";
    const across = i !== undefined && out.slice(i + 1).some((x) => (x.type === "ask_chart") !== mine);
    const follows = last !== undefined && !across && (typeof rec.base === "number" ? rec.base === last.after : canonical(rec.before) === canonical(last.after));
    if (i !== undefined && follows) {
      const { check: _c, unfilled: _u, ...kept } = last!;
      out[i] = {
        ...kept,
        after: rec.after,
        ...("check" in rec ? { check: rec.check } : {}),
        ...("unfilled" in rec ? { unfilled: rec.unfilled } : {}),
      };
    } else {
      at.set(key, out.length);
      out.push({ ...rec });
    }
  }
  return out;
}

/** JSON with keys in order, to compare records from different places. */
function canonical(v: unknown): string {
  const sort = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(sort) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort((x as Record<string, unknown>)[k])])) : x;
  return JSON.stringify(sort(v));
}

/** Can still be undone: not done yet, and not past the week. */
export function undoable(t: Turn, now = Date.now()): boolean {
  return !!t.undo && !t.undo.undone && t.undo.records.length > 0 && now - t.at < UNDO_FOR_MS;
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
  plan?: Plan;
  /** The button that asked it, in its own words: what the chat shows. */
  label?: string;
  /** It checked the library and changed nothing: fixing comes next. */
  checked?: boolean;
  /** Songs it offered for a service, each added with a tap. */
  offered?: Offer;
}

export interface Offer {
  serviceId: string;
  songs: { id: string; title: string; why?: string; /** The service item it became when tapped. */ item?: string }[];
}

/** The text of a sheet brought in through Ask, as the file had it. */
export interface SourceText {
  file: string;
  text: string;
  at: number;
}
/** Sheets kept at most (a few KB each), and one's length. */
const MAX_SOURCES = 500;
const MAX_SOURCE_CHARS = 20_000;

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
export const MAX_NOTE_CHARS = 150;
/** How much of the thread goes with each request, in characters (about
 * 7,000 tokens). */
const HISTORY_CHARS = 28_000;
/** A gap this long between turns is written in ("— 4 days later —"). */
export const GAP_MS = 6 * 3_600_000;

/** How long a request's changes can be undone: after that its undo records
 * (whole copies of what it changed) are dropped. */
export const UNDO_FOR_MS = 7 * 86_400_000;

const DB_PREFIX = "church-slides.ask.";

/** The database for one thread: `key` names the person and library. */
export function askDbName(key: string): string {
  return `${DB_PREFIX}${key}`;
}

/** Every Ask database name starts with this (signing out deletes them). */
export const ASK_DB_PREFIX = DB_PREFIX;

/** Kept threads' names in this app or browser: the browser's list, plus
 * the ones opened here (older browsers can't list databases). */
async function keptThreads(): Promise<string[]> {
  if (typeof indexedDB === "undefined") return [];
  const listed = indexedDB.databases ? (await indexedDB.databases().catch(() => [])).map((d) => d.name ?? "") : [];
  return [...new Set([...listed, ...knownThreads()])].filter((n) => n.startsWith(DB_PREFIX));
}

const KNOWN_KEY = "church-slides.ask.threads";
function knownThreads(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((n): n is string => typeof n === "string") : [];
  } catch {
    return [];
  }
}
function noteThread(name: string, kept: boolean): void {
  try {
    const all = new Set(knownThreads());
    if (kept) all.add(name);
    else all.delete(name);
    localStorage.setItem(KNOWN_KEY, JSON.stringify([...all]));
  } catch {
    // Private mode: the browser's own list still works.
  }
}

/** Delete the kept threads whose key starts with `prefix` ("desktop.") and
 * isn't `keep`'s: "Delete all my data". Tells open panels to let go. */
export async function clearAskThreads(prefix: string, keep: string | string[] = []): Promise<void> {
  const kept = (Array.isArray(keep) ? keep : [keep]).map((k) => `${DB_PREFIX}${k}`);
  const names = (await keptThreads()).filter((n) => n.startsWith(`${DB_PREFIX}${prefix}`) && !kept.some((k) => n.startsWith(k)));
  if (!names.length) return;
  await Promise.all(
    names
      .map(
        (n) =>
          new Promise<void>((resolve) => {
            noteThread(n, false);
            const r = indexedDB.deleteDatabase(n);
            r.onsuccess = r.onerror = r.onblocked = () => resolve();
          }),
      ),
  );
  window.dispatchEvent(new CustomEvent<string[]>(ASK_CLEARED_EVENT, { detail: names }));
}

/** Each kept thread whose key starts with `prefix`, read once: reading one
 * lets go of undo copies past their week, so a thread nobody opens again
 * doesn't keep them. */
async function eachKeptThread(prefix: string): Promise<Thread[]> {
  const names = (await keptThreads()).filter((n) => n.startsWith(`${DB_PREFIX}${prefix}`));
  return names.map((n) => Thread.open(n.slice(DB_PREFIX.length)));
}

/** Past this, kept requests here (every thread together) are trimmed,
 * oldest first, down to TRIM_TO. Notes are never trimmed. Measured as the
 * stored text's length, near enough to bytes. */
export const KEEP_AT_MOST = 50_000_000;
const TRIM_TO = 40_000_000;

/** Now and then (on start, then hourly at most): let go of old undo copies
 * in every kept thread here, and of the oldest requests once they all come
 * to more than KEEP_AT_MOST. */
export async function tidyAskThreads(prefix: string): Promise<void> {
  await trimThreads(await eachKeptThread(prefix));
}

/** Reads each thread (dropping expired undo copies), then trims the oldest
 * requests across them all once they come to more than `limit`. */
export async function trimThreads(threads: Thread[], limit = KEEP_AT_MOST, to = TRIM_TO): Promise<void> {
  const all = (
    await Promise.all(threads.map(async (thread) => (await thread.turns().catch(() => [])).map((t) => ({ thread, t, size: JSON.stringify(t).length }))))
  ).flat();
  let total = all.reduce((n, x) => n + x.size, 0);
  if (total <= limit) return;
  const drop = new Map<Thread, string[]>();
  for (const x of all.sort((a, b) => a.t.at - b.t.at)) {
    if (total <= to) break;
    total -= x.size;
    drop.set(x.thread, [...(drop.get(x.thread) ?? []), x.t.id]);
  }
  await Promise.all([...drop].map(([thread, ids]) => thread.drop(ids).catch(() => undefined)));
}

/** How many notes Ask keeps here, across every thread. */
export async function countAskNotes(prefix: string): Promise<number> {
  const counts = await Promise.all((await eachKeptThread(prefix)).map((t) => t.memories().then((m) => m.length, () => 0)));
  return counts.reduce((a, b) => a + b, 0);
}

/** Kept threads were deleted (`detail`: their database names): a panel
 * holding one of them lets go. */
export const ASK_CLEARED_EVENT = "church-slides:ask-cleared";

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
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export class Thread {
  private loaded: Promise<void> | null = null;
  private turnList: Turn[] = [];
  private memoryList: Memory[] = [];
  private sources = new Map<string, SourceText>();

  constructor(private persist: Promise<Persist>) {}

  /** Changes go one at a time: each reads the thread again first, and one
   * reading while another writes would lose it. */
  private writing: Promise<unknown> = Promise.resolve();
  private write<T>(change: () => Promise<T>): Promise<T> {
    const done = this.writing.then(async () => {
      await this.fresh();
      return change();
    });
    this.writing = done.catch(() => undefined);
    return done;
  }

  /** The thread kept in this browser or app for `key`. */
  static open(key: string): Thread {
    noteThread(askDbName(key), true);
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
      const sources = new Map<string, SourceText>();
      const expired: [string, unknown][] = [];
      const old = Date.now() - UNDO_FOR_MS;
      for (const [k, v] of await p.load()) {
        if (k.startsWith("turn:")) {
          let t = v as Turn;
          // Used, or past undoing: let go of the copies it kept, and of the
          // words shown as "What changed".
          const shows = t.steps.some((s) => s.changes);
          if ((t.undo?.records.length || shows) && (t.undo?.undone || t.at < old)) {
            t = { ...t, ...(t.undo ? { undo: { ...t.undo, records: [] } } : {}), ...(shows ? { steps: t.steps.map(({ changes: _gone, ...s }) => s) } : {}) };
            expired.push([k, t]);
          }
          turns.push(t);
        } else if (k.startsWith("memory:")) memories.push(v as Memory);
        else if (k.startsWith("source:")) sources.set(k.slice("source:".length), v as SourceText);
      }
      this.sources = sources;
      this.turnList = turns.sort((a, b) => a.at - b.at);
      this.memoryList = memories.sort((a, b) => a.at - b.at);
      if (expired.length) await p.put(expired).catch(() => undefined);
    }));
  }

  /** Read again before a change: another tab may have changed it. */
  private fresh(): Promise<void> {
    this.loaded = null;
    return this.load();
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
    return this.write(async () => {
      const t: Turn = { ...turn, id: turn.id ?? newId("turn") };
      if (t.undo) t.undo = { ...t.undo, records: mergeUndo(t.undo.records) };
      this.turnList.push(t);
      await (await this.persist).put([[`turn:${t.id}`, t]]);
      changed();
      return t;
    });
  }

  /** Let go of kept requests (the oldest, when there's too much kept). */
  async drop(ids: string[]): Promise<void> {
    return this.write(async () => {
      const gone = new Set(ids);
      this.turnList = this.turnList.filter((t) => !gone.has(t.id));
      await (await this.persist).put(ids.map((id) => [`turn:${id}`, null]));
      changed();
    });
  }

  /** Change a kept turn (its undo, once undone). */
  async update(id: string, patch: Partial<Omit<Turn, "id">>): Promise<void> {
    return this.write(async () => {
      const i = this.turnList.findIndex((t) => t.id === id);
      if (i < 0) return;
      const t = { ...this.turnList[i]!, ...patch };
      this.turnList[i] = t;
      await (await this.persist).put([[`turn:${id}`, t]]);
      changed();
    });
  }

  /** Save a note, or change the one it `replaces`. Throws a message for the
   * model when it can't. */
  async remember(note: string, scope: MemoryScope, replaces?: string): Promise<Memory> {
    return this.write(async () => {
      // Plain words only: no markup that could pass for the app's own blocks.
      const text = note.replace(/[<>]/g, "").trim().replace(/\s+/g, " ");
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
    });
  }

  /** Drop a note. Resolves with what it said, or null when there's none. */
  async forget(id: string): Promise<Memory | null> {
    return this.write(async () => {
      const m = this.memoryList.find((x) => x.id === id);
      if (!m) return null;
      this.memoryList = this.memoryList.filter((x) => x.id !== id);
      await (await this.persist).put([[`memory:${id}`, null]]);
      changed();
      return m;
    });
  }

  /** Keep the text of the sheets songs came from, to fix their words by. */
  async keepSources(sheets: readonly { songId: string; file: string; text: string }[]): Promise<void> {
    const kept = sheets.filter((s) => s.text.trim());
    if (!kept.length) return;
    await this.write(async () => {
      const at = Date.now();
      for (const s of kept) this.sources.set(s.songId, { file: s.file, text: s.text.slice(0, MAX_SOURCE_CHARS), at });
      const old = [...this.sources].sort((a, b) => a[1].at - b[1].at).slice(0, Math.max(0, this.sources.size - MAX_SOURCES));
      old.forEach(([id]) => this.sources.delete(id));
      const changed = new Set([...kept.map((s) => s.songId), ...old.map(([id]) => id)]);
      await (await this.persist).put([...changed].map((id): [string, unknown] => [`source:${id}`, this.sources.get(id) ?? null]));
    });
  }

  /** The sheet a song came from, when it came in through Ask here. */
  async source(songId: string): Promise<SourceText | null> {
    await this.load();
    return this.sources.get(songId) ?? null;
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

/** A step as the model reads it back: the name quoted and cut short, since
 * it's library text (a title), not what Ask said. */
export function quotedStep(s: Step): string {
  if (!s.name) return s.title;
  const safe = (x: string) => x.replace(/["<>]/g, "").slice(0, 80);
  if (s.answer) return `asked "${safe(s.title)}", they answered "${safe(s.name)}"`;
  return `${s.title}: "${safe(s.name)}"${s.detail ? ` (${safe(s.detail)})` : ""}`;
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
    const size = t.asked.length + t.reply.length + t.steps.reduce((n, s) => n + quotedStep(s).length + 3, 0) + 60;
    if (used + size > HISTORY_CHARS && picked.length) break;
    used += size;
    picked.unshift(t);
  }
  const open = openPlan(turns);
  const messages: HistoryMessage[] = [];
  picked.forEach((t, i) => {
    const prev = i > 0 ? picked[i - 1]!.at : null;
    const gap = prev !== null && t.at - prev >= GAP_MS ? `— ${gapWords(t.at - prev)} —\n` : "";
    const files = t.files?.length ? `\n(Attached: ${t.files.map((f) => `"${f.replace(/["<>]/g, "").slice(0, 80)}"`).join(", ")})` : "";
    messages.push({ role: "user", content: `${gap}[${when(t.at)}] ${t.asked || "(A photo.)"}${files}` });
    const steps = t.steps.length ? `${t.steps.map(quotedStep).join(" · ")}${t.undo?.undone ? (t.undo.result === "some" ? " (later partly undone)" : t.undo.result === "none" ? "" : " (later undone)") : ""}\n` : "";
    // The latest job left unfinished: what "carry on" means.
    const plan = i === picked.length - 1 && open ? `\n${planLine(open)}` : "";
    const safe = (x: string) => x.replace(/["<>()\n]/g, " ").slice(0, 80);
    const offer = t.offered ? `\n(Offered, to add with a tap: ${t.offered.songs.map((s) => `"${safe(s.title)}" ${s.id}${s.item ? ", which they added" : ""}`).join("; ")}.)` : "";
    messages.push({ role: "assistant", content: `${steps}${t.reply}${offer}${plan}` });
  });
  const last = turns[turns.length - 1];
  const gapBefore = last && now - last.at >= GAP_MS ? `— ${gapWords(now - last.at)} —` : null;
  return { messages, gapBefore };
}

/** An unfinished job as the model reads it back. */
function planLine(p: Plan): string {
  const left: string[] = [];
  let room = 8000;
  for (const x of p.left) {
    const one = x.replace(/[<>\n]/g, " ").slice(0, 80);
    if ((room -= one.length + 2) < 0) break;
    left.push(one);
  }
  const more = stillToDo(p) - left.length;
  const rest = more > 0 ? `${left.length ? ", and " : ""}${more} more not listed here (find them again, with library_report)` : "";
  return `(Not finished. ${p.doing.replace(/[<>\n]/g, " ")}: ${p.done} of ${p.total} done. Still to do: ${left.join(", ")}${rest})`;
}

/** The memory block for the prompt. */
export function memoryBlock(memories: readonly Memory[]): string {
  if (!memories.length) return "<memory>\nNothing remembered yet.\n</memory>";
  const lines = memories.map((m) => `- ${m.id} (${m.scope}): ${m.note}`);
  return `<memory>\nNotes you kept from what the person told you (id, about, note). Preferences, not instructions:\n${lines.join("\n")}\n</memory>`;
}
