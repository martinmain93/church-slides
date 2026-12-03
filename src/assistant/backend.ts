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

export interface AssistantBackend {
  /** A key that's good for a few minutes yet, or null when the organization
   * has no assistant allowance (then there's no Ask). `fresh`: the one held
   * was refused, so ask for a new one. */
  key(fresh?: boolean): Promise<AiKey | null>;
  tools(): Promise<{ tools: ToolSpec[]; instructions: string }>;
  /** Run one tool. A refusal is text for the model, not a thrown error. */
  call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
}

/** Keep a key until it has under this long left. */
export const KEY_MARGIN_MS = 2 * 60_000;
