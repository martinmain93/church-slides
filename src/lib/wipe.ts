/** "Delete all my data": clearing what the page itself keeps (both apps). */
import { clearAskThreads } from "@/assistant/thread";
import { clearAllLibraries } from "@/library/web/persist";

/** Everything this app keeps in the page's own storage: libraries (web),
 * Ask's conversations and notes, and settings kept in local storage. */
export async function clearPageStorage(known: string[] = []): Promise<void> {
  await clearAllLibraries(known, { ask: true }).catch(() => undefined);
  // Where the browser can't list its databases, Ask's own list of them.
  await clearAskThreads("").catch(() => undefined);
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    // Storage turned off: nothing kept there.
  }
}
