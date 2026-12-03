/**
 * Keep an AI key until it's nearly out, and ask for one at most once at a
 * time. Shared by both apps' assistant backends.
 */

import { KEY_MARGIN_MS, type AiKey } from "@/assistant/backend";

export function keyCache(fetchKey: () => Promise<AiKey | null>): (fresh?: boolean) => Promise<AiKey | null> {
  let held: AiKey | null = null;
  let asking: Promise<AiKey | null> | null = null;
  return (fresh = false) => {
    if (fresh) held = null;
    if (held && held.expiresAt - Date.now() > KEY_MARGIN_MS) return Promise.resolve(held);
    asking ??= fetchKey().then(
      (k) => {
        held = k;
        asking = null;
        return k;
      },
      (err: unknown) => {
        asking = null;
        throw err;
      },
    );
    return asking;
  };
}
