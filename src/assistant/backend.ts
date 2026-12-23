/**
 * What the assistant (Ask) needs from the app it runs in
 * (docs/roadmap/ASSISTANT.md): the organization's AI key, and the library
 * tools. The tools are the MCP tools outside assistants use, so Ask and
 * Claude can do exactly the same things:
 *
 * - on the slides computer, the app's own (`src-tauri/src/mcp/tools.rs`), on
 *   the library that's open (`desktopAssistant.ts`);
 * - on the web, the server's, on the organization's library
 *   (`src/web/assistant.ts`).
 */

/** One tool, as the MCP servers describe it. */
export interface ToolSpec {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

/** A key for the server's AI gateway (`/ai/v1`), from the organization. */
export interface AiKey {
  baseUrl: string;
  key: string;
  /** Unix milliseconds. */
  expiresAt: number;
}

/** What a tool said. A refusal is text for the model, not a thrown error.
 * `undo`: what takes the change back, to hand to `undo` as it came. */
export interface ToolAnswer {
  text: string;
  isError: boolean;
  undo?: unknown[];
  /** It may or may not have been done: nobody knows yet. */
  unsure?: boolean;
}

/** The connection isn't answering. */
export class NoAnswerError extends Error {
  constructor() {
    super("Can't reach Church Slides. Check the connection and try again.");
  }
}

/** `asking`, or a NoAnswerError after this long: a stalled connection
 * mustn't hold up the person. */
export async function within<T>(asking: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([asking, new Promise<never>((_, no) => (timer = setTimeout(() => no(new NoAnswerError()), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** `settle`, but no longer than a few seconds. What didn't go now goes with
 * the next sync. Resolves with whether it finished. */
export async function settleSoon(settle: (() => Promise<void>) | undefined, ms = 4000): Promise<boolean> {
  if (!settle) return true;
  return within(settle(), ms).then(() => true, () => false);
}

export interface ToolList {
  tools: ToolSpec[];
  instructions: string;
  /** A change can be sent again safely, with the same id. (Older servers can't.) */
  repeats?: boolean;
}

export interface AssistantBackend {
  /** A key that's good for a few minutes yet, or null when the organization
   * has no assistant allowance (then there's no Ask). `fresh`: the one held
   * was refused, so ask for a new one. */
  key(fresh?: boolean): Promise<AiKey | null>;
  /** Which app it's in, for answers about how to do things. */
  app?: "desktop" | "web";
  tools(): Promise<ToolList>;
  /** Run one tool. `id`, when the list says `repeats`: this change's own, so
   * that sent again with it, it's made only once. Throws when no answer
   * came: a change may have been made or not. */
  call(name: string, args: Record<string, unknown>, id?: string): Promise<ToolAnswer>;
  /** Take back one request's changes, newest first. Anything changed since
   * by someone else is left alone and named in `skipped`. */
  undo?(records: unknown[]): Promise<UndoResult>;
  /** After this device changed the library itself (an import), or before it
   * reads what a tool changed: on the web, wait for this browser and the
   * server to have the same; on the desktop, have the open pages reload. */
  settle?(): Promise<void>;
}

export interface UndoResult {
  /** How many changes were taken back. */
  undone: number;
  /** What was left because it changed since: "Sunday 6 Dec". */
  skipped: string[];
}

/** Keep a key until it has under this long left. */
export const KEY_MARGIN_MS = 2 * 60_000;
