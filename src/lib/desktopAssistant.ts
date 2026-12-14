/**
 * Ask on the slides computer: the app's own MCP tools on the library that's
 * open (`src-tauri/src/assistant.rs`), and the organization's AI key the app
 * already keeps for the AI engine (`hosted_ai.rs`).
 */

import type { AssistantBackend, ToolSpec, UndoResult } from "@/assistant/backend";
import { keyCache } from "@/assistant/keyCache";
import { invoke } from "@/lib/invoke";

export const desktopAssistant: AssistantBackend = {
  key: keyCache(async () => {
    const k = await invoke<{ baseUrl: string; key: string; expiresAt: number; features: string[] } | null>("assistant_key");
    return k?.features.includes("agent") ? { baseUrl: k.baseUrl, key: k.key, expiresAt: k.expiresAt } : null;
  }),
  tools: () => invoke<{ tools: ToolSpec[]; instructions: string }>("assistant_tools"),
  call: (name, args) => invoke<{ text: string; isError: boolean; undo?: unknown[] }>("assistant_call", { name, arguments: args }),
  undo: (records) => invoke<UndoResult>("assistant_undo", { records }),
};
