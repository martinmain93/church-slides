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
}

/** `settle`, but no longer than a few seconds: a stalled connection mustn't
 * hold up the person. What didn't go now goes with the next sync. */
export async function settleSoon(settle: (() => Promise<void>) | undefined, ms = 4000): Promise<void> {
  if (!settle) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([settle().catch(() => undefined), new Promise<void>((r) => (timer = setTimeout(r, ms)))]);
  clearTimeout(timer);
}

export interface AssistantBackend {
  /** A key that's good for a few minutes yet, or null when the organization
   * has no assistant allowance (then there's no Ask). `fresh`: the one held
   * was refused, so ask for a new one. */
  key(fresh?: boolean): Promise<AiKey | null>;
  /** Which app it's in, for answers about how to do things. */
  app?: "desktop" | "web";
  tools(): Promise<{ tools: ToolSpec[]; instructions: string }>;
  /** Run one tool. */
  call(name: string, args: Record<string, unknown>): Promise<ToolAnswer>;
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
