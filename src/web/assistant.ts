/**
 * Ask on the web: the server's MCP tools on the organization's library
 * (`/v1/orgs/{id}/assistant/*`), and the organization's AI key. Changes come
 * back to this browser through sync, as anyone else's do.
 */

import type { AssistantBackend, ToolSpec, UndoResult } from "@/assistant/backend";
import { keyCache } from "@/assistant/keyCache";
import { ApiError, type BrowserSession } from "@/lib/account/browserSignIn";

/** `settle`: this browser's copy and the server's made the same. */
export function webAssistant(session: BrowserSession, orgId: string, settle?: () => Promise<void>): AssistantBackend {
  const base = `/orgs/${encodeURIComponent(orgId)}`;
  return {
    app: "web",
    key: keyCache(async () => {
      try {
        const k = await session.api<{ key: string; expiresAt: number; baseUrl: string; features?: string[] }>("POST", `${base}/ai/key`);
        return k.features?.includes("agent") ? { key: k.key, expiresAt: k.expiresAt, baseUrl: k.baseUrl } : null;
      } catch (err) {
        // Not this role, or not on the plan: no Ask (not an error to show).
        if (err instanceof ApiError && (err.status === 403 || err.status === 402)) return null;
        throw err;
      }
    }),
    tools: () => session.api<{ tools: ToolSpec[]; instructions: string }>("GET", `${base}/assistant/tools`),
    call: (name, args) => session.api<{ text: string; isError: boolean; undo?: unknown[] }>("POST", `${base}/assistant/call`, { name, arguments: args }),
    undo: (records) => session.api<UndoResult>("POST", `${base}/assistant/undo`, { records }),
    ...(settle ? { settle } : {}),
  };
}
