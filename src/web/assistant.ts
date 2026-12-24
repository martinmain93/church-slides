/**
 * Ask on the web: the server's MCP tools on the organization's library
 * (`/v1/orgs/{id}/assistant/*`), and the organization's AI key. Changes come
 * back to this browser through sync, as anyone else's do.
 */

import { NoAnswerError, within, type AssistantBackend, type ToolAnswer, type ToolList, type UndoResult } from "@/assistant/backend";
import { keyCache } from "@/assistant/keyCache";
import { ApiError, NotMemberError, OfflineError, SignedOutError, type BrowserSession } from "@/lib/account/browserSignIn";

/** A tool answers in a second or two; past this the connection has stalled. */
const ANSWER_MS = 30_000;

/** What the server says, or NoAnswerError when nothing comes back. (The limit
 * is Ask's: the session's other callers wait as long as they like.) */
const reach = <T>(asking: Promise<T>): Promise<T> =>
  within(asking, ANSWER_MS).catch((err: unknown) => {
    throw err instanceof OfflineError ? new NoAnswerError() : err;
  });

/** `settle`: this browser's copy and the server's made the same. */
export function webAssistant(session: BrowserSession, orgId: string, settle?: () => Promise<void>): AssistantBackend {
  const base = `/orgs/${encodeURIComponent(orgId)}`;
  return {
    app: "web",
    key: keyCache(async () => {
      try {
        const k = await reach(session.api<{ key: string; expiresAt: number; baseUrl: string; features?: string[] }>("POST", `${base}/ai/key`));
        return k.features?.includes("agent") ? { key: k.key, expiresAt: k.expiresAt, baseUrl: k.baseUrl } : null;
      } catch (err) {
        // Not this role, or not on the plan: no Ask (not an error to show).
        if (err instanceof ApiError && (err.status === 403 || err.status === 402)) return null;
        throw err;
      }
    }),
    tools: () => reach(session.api<ToolList>("GET", `${base}/assistant/tools`)),
    call: (name, args, id) =>
      reach(session.api<ToolAnswer>("POST", `${base}/assistant/call`, { name, arguments: args, ...(id ? { call: id } : {}) })).catch((err: unknown) => {
        // Turned away (signed out, not a member, not allowed): nothing was done.
        // Anything else (no answer, one cut off part way) may have got through first.
        if (err instanceof SignedOutError || err instanceof NotMemberError || (err instanceof ApiError && err.status < 500)) return { text: err.message, isError: true };
        throw err;
      }),
    undo: (records) => reach(session.api<UndoResult>("POST", `${base}/assistant/undo`, { records })),
    ...(settle ? { settle } : {}),
  };
}
