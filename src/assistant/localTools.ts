/**
 * Ask's tools that run in the app rather than in the library's tool layer:
 * the kept thread and notes, the plan of a long job, help, the library
 * report, a song's sheet, small edits to its words, and questions with
 * something to tap (docs/roadmap/ASSISTANT_NEXT.md).
 */

import { settleSoon, type ToolSpec } from "@/assistant/backend";
import { help } from "@/help/ask";
import { CHECKS, libraryReport } from "@/assistant/libraryReport";
import type { TextEdit } from "@/assistant/lyrics";
import { quotedStep, stillToDo, type MemoryScope, type Plan, type Step, type Thread, type Offer } from "@/assistant/thread";
import type { LibrarySource } from "@/library/source";

const text = (description: string) => ({ type: "string", description });
const reads = { readOnlyHint: true };

const HISTORY: ToolSpec[] = [
  {
    name: "search_history",
    title: "Search earlier requests",
    description:
      "Search what the person asked you, and what you did, in earlier requests in this library: older than the ones you can see. Read the library first (\"like we did at Easter\": read the Easter service); search here for what only the conversation has. Every word must match.",
    inputSchema: { type: "object", properties: { query: text("A few words to look for.") }, required: ["query"] },
    annotations: reads,
  },
  {
    name: "remember",
    title: "Remember",
    description:
      "Keep a short note for every later request: how this church does things, or how this person likes things done. To change or correct a note, pass its id as replaces instead of adding another.",
    inputSchema: {
      type: "object",
      properties: {
        note: text("One plain sentence, under 150 characters."),
        scope: { type: "string", enum: ["organization", "me"], description: "organization: how the church does things. me: this person's own preference." },
        replaces: text("The id of the note this changes or corrects."),
      },
      required: ["note", "scope"],
    },
  },
  {
    name: "forget",
    title: "Forget",
    description: "Drop a note that's wrong or no longer true.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
];

const EDIT: ToolSpec[] = [
  {
    name: "edit_song_text",
    title: "Edit a song's words",
    description:
      "Change part of a song's words by finding text and replacing it: the way to fix a word, join a split one (\"de - scend\"), relabel a section (find \"[Verse 3]\"), or split or join slides (a blank line). Read the song first (get_song) and copy what to find exactly, line breaks included. Use this rather than update_song's body_text. All the edits are made, or none. Words you add must be on the song's sheet (get_source_text), in what the person typed, or already in the song.",
    inputSchema: {
      type: "object",
      properties: {
        song_id: { type: "string" },
        edits: {
          type: "array",
          items: {
            type: "object",
            properties: {
              find: text("Text in the song's words now, exactly, with enough around it to be the only one."),
              replace: text("What to put there."),
              all: { type: "boolean", description: "Change every place it appears." },
            },
            required: ["find", "replace"],
          },
        },
      },
      required: ["song_id", "edits"],
    },
  },
  {
    name: "get_source_text",
    title: "Read a song's sheet",
    description: "The text of the sheet a song was brought in from, as the file had it (chords and all), to fix the song's words by. Only for sheets dropped on Ask on this device.",
    inputSchema: { type: "object", properties: { song_id: { type: "string" } }, required: ["song_id"] },
    annotations: reads,
  },
];

const HELP: ToolSpec = {
  name: "help",
  title: "Look up how the app works",
  description: "How to do something in Church Slides (screens, band tablets, importing, keys, the AI, adding people). Look here whenever the person asks how, where or why in the app, and answer only from it.",
  inputSchema: { type: "object", properties: { question: text("What they want to know, in a few words.") }, required: ["question"] },
  annotations: reads,
};

const PLAN: ToolSpec = {
  name: "plan",
  title: "Keep a plan",
  description:
    "For a job over many songs or services (more than about 8): say how far it has got, so the person sees it and \"carry on\" can pick it up later. Call it at the start with everything still to do, then again beside your other calls after every few items. Answers with what the app has counted as changed.",
  inputSchema: {
    type: "object",
    properties: {
      doing: text('A few words the person reads, e.g. "Checking songs".'),
      done: { type: "integer", description: "How many are finished, including ones that needed nothing." },
      total: { type: "integer", description: "How many there are in all." },
      left: { type: "array", items: { type: "string" }, description: "The ids still to do, in order." },
    },
    required: ["doing", "done", "total", "left"],
  },
  annotations: reads,
};

const OFFER: ToolSpec = {
  name: "suggest_songs",
  title: "Suggest songs",
  description:
    "Show the person songs from the library that would fit a service, each with a button that adds it to the end. Use it whenever they ask for suggestions for a service, once you've looked the songs up, instead of listing them in your reply. It adds nothing by itself.",
  inputSchema: {
    type: "object",
    properties: {
      service_id: { type: "string" },
      songs: {
        type: "array",
        items: { type: "object", properties: { song_id: { type: "string" }, why: text('Why it fits, in under eight words: "Same key, not sung since October".') }, required: ["song_id"] },
        description: "Two or three songs, the best first (up to five if they ask for more). Never a whole set.",
      },
    },
    required: ["service_id", "songs"],
  },
  annotations: reads,
};

const REPORT: ToolSpec = {
  name: "library_report",
  title: "Check the library",
  description:
    "Checks every song in the library at once and says which need attention. Start here for anything about the whole library (\"fix every song\", \"find duplicates\", \"what's missing\") instead of reading every song; then read only the songs it names. With no check: a count and a few examples of each.",
  inputSchema: {
    type: "object",
    properties: {
      check: { type: "string", enum: Object.keys(CHECKS), description: Object.entries(CHECKS).map(([k, v]) => `${k}: ${v}`).join("; ") },
      offset: { type: "integer", description: "To read on, when there are more." },
    },
  },
  annotations: reads,
};

const ASK: ToolSpec = {
  name: "ask_person",
  title: "Ask the person",
  description:
    "Ask one short question with answers to tap, and wait. Only when you can't go on without knowing: two songs fit equally well, or it isn't clear which service. Never to ask leave for something they already asked for.",
  inputSchema: {
    type: "object",
    properties: {
      question: text("One short question."),
      options: { type: "array", items: { type: "string" }, description: "Two to five answers, each a few words that tell it apart (a writer, a first line, a date)." },
    },
    required: ["question", "options"],
  },
  annotations: reads,
};

const SHEETS: ToolSpec = {
  name: "ask_for_sheets",
  title: "Ask for missing sheets",
  description:
    "Songs the library doesn't have, or that have no chords: ask the person to drop their sheets now, and wait. Do everything else first. They may skip it. Answers with what was brought in.",
  inputSchema: { type: "object", properties: { songs: { type: "array", items: { type: "string" }, description: "The titles." } }, required: ["songs"] },
  annotations: reads,
};

/** What the panel offers a request beyond the model's reply. */
export interface PanelHooks {
  onStep: (step: Step) => void;
  /** Show a question with answers to tap; null when it's dismissed. */
  choose?: (question: string, options: string[]) => Promise<string | null>;
  /** Ask for song files, bring them in, and say what came of it, or what the
   * person typed instead; null when they skip. */
  sheets?: (songs: string[], onStep: (step: Step) => void, touched: ReadonlySet<string>) => Promise<{ report?: string; said?: string; undo?: unknown[] } | null>;
  /** How far a long job has got. */
  onPlan?: (plan: Plan) => void;
  /** It checked the whole library. */
  onChecked?: () => void;
  /** Show songs to add to a service, each with a button. */
  onOffer?: (offer: Offer) => void;
}

/** What one request has done so far, counted here, not by the model. */
export class Tally {
  private changed = { song: new Set<string>(), service: new Set<string>() };
  private deleted = { song: 0, service: 0 };
  refused = 0;
  add(link: Step["link"]): void {
    if (link?.kind === "song" || link?.kind === "service") this.changed[link.kind].add(link.id);
  }
  gone(kind: "song" | "service"): void {
    this.deleted[kind]++;
  }
  toString(): string {
    const { song, service } = this.deleted;
    const n = (count: number, what: string) => `${count} ${what}${count === 1 ? "" : "s"}`;
    return `${n(this.changed.song.size, "song")} and ${n(this.changed.service.size, "service")} changed${song || service ? `, ${[song && n(song, "song"), service && n(service, "service")].filter(Boolean).join(" and ")} deleted` : ""} in this request${this.refused ? `, ${n(this.refused, "change")} refused` : ""}`;
  }
}

export interface LocalContext {
  hooks: PanelHooks;
  thread: Thread;
  library?: LibrarySource;
  tally: Tally;
  plan?: Plan;
  /** Text the person didn't write is in this very request: a file or photo
   * that came with it, or a sheet read since. */
  filed: boolean;
  /** What Ask asked about its notes, when the person just said yes to it. */
  agreed: string;
  /** What the person asked for: this request, their answers during it, and
   * for "carry on" the request that started the job. */
  wanted: string;
  /** What the person typed or handed over: where words may come from. */
  sources: string[];
  /** What takes back this request's changes so far, oldest first. */
  undo: unknown[];
  /** Other songs and their sheets read on the way: a line can be copied from
   * one whole. */
  elsewhere: string[];
  /** The services made in this request, by id. */
  made: Map<string, { name: string; date: string | null }>;
  /** What was being made when no answer came: it may be there already. */
  unsure?: string;
  /** Some change in this request got no answer: "I made it" may well be true. */
  lost?: boolean;
  /** Which app this is: what the help says depends on it. */
  app: "desktop" | "web";
  /** This device's library made the same as the tools'. */
  settle?: () => Promise<void>;
  /** Save a song's edited words, once they've been checked. */
  editSong: (songId: string, edits: TextEdit[]) => Promise<string>;
}

/** The tools to offer: some need the library, or a panel to ask in. */
export function localTools(library: LibrarySource | undefined, hooks: PanelHooks): ToolSpec[] {
  return [...HISTORY, ...EDIT, HELP, PLAN, ...(library ? [REPORT] : []), ...(hooks.choose ? [ASK] : []), ...(hooks.sheets ? [SHEETS] : []), ...(library && hooks.onOffer ? [OFFER] : [])];
}

/** Text from a file, unable to close or open the blocks the app puts such
 * text in: it can't pass for the person's words, or the app's. */
export const inert = (s: string): string => s.replace(/<(?=\s{0,20}\/?\s{0,20}(?:document|sheet|imported|memory|context)\b)/gi, "‹").replace(/\((?=\s{0,20}From the app\b)/gi, "[");

/** The person plainly saying how things are done, or putting it right. */
const TELLING = /\b(?:remember|from now on|always|never|next time|make a note|note that|usually|prefers?)\b|^\s*no\b/i;
/** The person saying a note is wrong or can go. */
const UNTELLING = /\b(?:forget|no longer|any ?more|wrong|stop|(?:isn['’]?t|not) (?:right|true)|(?:delete|remove|drop|clear)\b[^.\n]*\b(?:notes?|memory|memories))\b|^\s*no\b/i;

const YES = /^\s*(?:yes|yep|yeah|yup|sure|ok(?:ay)?|please|do|go ahead|correct|right|sounds good|that['’]?s right)\b[^.\n]{0,40}[.!]?\s*$/i;
const ABOUT_NOTES = /\b(?:remember|notes?|next time|from now on|forget)\b/i;
/** The question a "yes" answers, when it was about remembering something. */
export const agreedTo = (text: string, turns: readonly { reply: string }[]): string => {
  const reply = turns[turns.length - 1]?.reply ?? "";
  return YES.test(text) && reply.includes("?") && ABOUT_NOTES.test(reply) ? reply : "";
};
const SMALL = new Set("the a an and or of in on to for at is are be it its we our us they their them he she his her with by from that this as i my you your do does have has song songs service services sunday church key when who".split(" "));
const wordsOf = (s: string) => (s.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}#♯♭]+/gu) ?? []).filter((w) => !SMALL.has(w));
/** Most of a note's words are ones the person used (or said yes to), give or
 * take an ending: it's theirs, not something read in the library, whose names
 * and words go along with every request. */
function theirs(note: string, said: string): boolean {
  const heard = wordsOf(said);
  const words = wordsOf(note);
  const near = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && a.slice(0, 4) === b.slice(0, 4));
  return words.length > 0 && words.filter((w) => heard.some((h) => near(w, h))).length >= words.length * 0.6;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : []);
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);

/** Run one, or null when `name` isn't one of these. */
export async function runLocal(name: string, args: Record<string, unknown>, ctx: LocalContext): Promise<string> {
  const { thread, hooks } = ctx;
  try {
    switch (name) {
      case "search_history": {
        const found = await thread.search(str(args.query));
        if (!found.length) return "Nothing earlier matches.";
        return found
          .map((t) => {
            const day = new Date(t.at).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
            const steps = t.steps.length ? `\n  did: ${t.steps.map(quotedStep).join(" · ")}` : "";
            return `- ${day}: asked "${t.asked}"${steps}\n  replied: ${t.reply}`;
          })
          .join("\n");
      }
      case "remember": {
        // A dropped file or photo can say anything: notes come from the
        // person's own words, in a request of their own.
        if (ctx.filed) return "Not kept: notes come from what the person says, not from files, photos or sheets. Ask them to send it in a message of its own, starting with \"Remember\".";
        // (Nor from songs, services, or a file from a while ago whose reply is
        // still in the history: the person says it plainly, in the note's own
        // words, or says yes when asked.)
        if (!TELLING.test(ctx.wanted) && !theirs(str(args.note), `${ctx.wanted}\n${ctx.agreed}`)) return "Not kept: notes come from what the person says about how things are done, not from songs, services or files. If it's worth keeping, ask them whether to remember it.";
        const scope: MemoryScope = args.scope === "me" ? "me" : "organization";
        const m = await thread.remember(str(args.note), scope, str(args.replaces) || undefined);
        hooks.onStep({ title: "Remembered", name: m.note, link: { kind: "notes", id: m.id } });
        return `Kept as ${m.id}. It's for later requests: don't change a service or song for it now, unless they asked for that too.`;
      }
      case "forget": {
        if (ctx.filed) return "Not forgotten: a file came with this request, and only the person can ask for that. Ask them to tell you again on its own.";
        if (!UNTELLING.test(ctx.wanted) && !UNTELLING.test(ctx.agreed)) return "Not forgotten: the person didn't say it's wrong. Ask them.";
        const gone = str(args.id) ? await thread.forget(str(args.id)) : null;
        if (!gone) return "Error: there's no note with that id.";
        hooks.onStep({ title: "Forgot", name: gone.note, link: { kind: "notes" } });
        return "Forgotten.";
      }
      case "help":
        return help(str(args.question), ctx.app);
      case "library_report":
        hooks.onChecked?.();
        return ctx.library ? inert(await libraryReport(ctx.library, args)) : "Error: not available here.";
      case "get_source_text": {
        const s = await thread.source(str(args.song_id));
        if (!s) return "There's no sheet kept for this song: it didn't come in through Ask on this device. To fix its words, ask the person to drop its sheet here or type the line.";
        // Its words can go into any song (two songs on one sheet, a copy). It
        // can also say anything: no notes or deletes on its word.
        ctx.elsewhere.push(s.text);
        ctx.filed = true;
        return `From the file "${s.file.replace(/["<>]/g, "")}":\n<sheet>\n${inert(s.text)}\n</sheet>`;
      }
      case "edit_song_text": {
        const edits = (Array.isArray(args.edits) ? args.edits : [])
          .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
          .map((e) => ({ find: str(e.find), replace: str(e.replace), all: e.all === true }));
        if (!str(args.song_id) || !edits.length) return "Error: give the song_id and at least one edit.";
        return await ctx.editSong(str(args.song_id), edits);
      }
      case "plan": {
        const all = strings(args.left);
        const left = all.slice(0, 1000);
        const total = Math.max(count(args.total), all.length);
        const plan: Plan = { doing: str(args.doing).trim().slice(0, 60) || "Working", done: Math.min(count(args.done), total), total, left };
        ctx.plan = plan;
        hooks.onPlan?.(plan);
        return `Noted: ${plan.done} of ${plan.total}, ${stillToDo(plan)} left. By the app's count, ${ctx.tally}.`;
      }
      case "ask_person": {
        const options = strings(args.options).slice(0, 5);
        const question = str(args.question).trim();
        if (!hooks.choose || !question || options.length < 2) return "Error: give one question and at least two answers.";
        const answer = await hooks.choose(question, options);
        if (answer === null) return "They didn't answer. Leave that part undone and say so in your reply.";
        // Typed: their own words. Tapped: words the model wrote, but theirs
        // to have wanted.
        ctx.wanted += `\n${answer}`;
        if (YES.test(answer) && ABOUT_NOTES.test(question)) ctx.agreed += `\n${question}`;
        if (!options.includes(answer)) ctx.sources.push(answer);
        return `They answered: ${answer}`;
      }
      case "suggest_songs": {
        const { library } = ctx;
        if (!library || !hooks.onOffer) return "Error: not available here.";
        const id = str(args.service_id);
        // (A service just made, or a song just added, may still be on its way here.)
        await settleSoon(ctx.settle);
        const service = await library.getSetlist(id);
        if (!service) return "Error: there's no service with that id.";
        const here = new Set(service.items.map((i) => i.song_id));
        const songs: Offer["songs"] = [];
        const left: string[] = [];
        for (const a of (Array.isArray(args.songs) ? args.songs : []).slice(0, 10) as ({ song_id?: unknown; why?: unknown } | null)[]) {
          const song = await library.getSong(str(a?.song_id));
          if (!song) left.push(`${str(a?.song_id) || "one with no id"}: not in the library`);
          else if (here.has(song.id)) left.push(`${song.title}: already in the service`);
          else if (songs.length < 5 && !songs.some((s) => s.id === song.id)) songs.push({ id: song.id, title: song.title, ...(str(a?.why).trim() ? { why: str(a?.why).trim().slice(0, 80) } : {}) });
        }
        if (!songs.length) return `Error: nothing to show. ${left.join("; ") || "Name the songs by id."}`;
        hooks.onOffer({ serviceId: id, songs });
        return inert(`Shown to the person, each with a button that adds it: ${songs.map((s) => s.title).join(", ")}.${left.length ? ` Left out: ${left.join("; ")}.` : ""} Reply with one short line; don't list them again.`);
      }
      case "ask_for_sheets": {
        const songs = strings(args.songs).slice(0, 30);
        if (!hooks.sheets || !songs.length) return "Error: name the songs.";
        const got = await hooks.sheets(songs, hooks.onStep, new Set(ctx.undo.map((r) => String((r as { id?: unknown } | null)?.id))));
        ctx.undo.push(...(got?.undo ?? []));
        if (!got) return "They skipped it for now. Say in your reply which sheets are still missing.";
        if (got.said) {
          ctx.wanted += `\n${got.said}`;
          ctx.sources.push(got.said);
        }
        // A file can say anything: no notes or deletes on its word.
        if (got.report) ctx.filed = true;
        return [got.said ? `They answered: ${got.said}` : "", inert(got.report ?? "")].filter(Boolean).join("\n");
      }
    }
  } catch (err) {
    return `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
  return "Error: unknown tool.";
}
