/**
 * Put a library song into the running service, after the item that's up.
 *
 * The order comes from the saved service, not the one the view was drawn
 * from: another computer may have taken an item out meanwhile, and an order
 * naming an item that's gone is refused.
 */

import { addSetlistItem, getSetlist, reorderSetlist, type SetlistDetail } from "@/lib/tauri";

export async function addSongAfter(
  setlistId: string,
  songId: string,
  afterItemId: string | undefined,
): Promise<{ itemId: string; fresh: SetlistDetail | null }> {
  // It goes at the end first.
  const itemId = await addSetlistItem(setlistId, songId);
  try {
    const ids = ((await getSetlist(setlistId))?.items ?? []).map((i) => i.id).filter((id) => id !== itemId);
    const at = afterItemId === undefined ? -1 : ids.indexOf(afterItemId);
    if (at >= 0 && at < ids.length - 1) {
      ids.splice(at + 1, 0, itemId);
      await reorderSetlist(setlistId, ids);
    }
  } catch (err) {
    // It's in the service, at the end: better there than called a failure,
    // and added again.
    console.error("placing the added song failed:", err);
  }
  return { itemId, fresh: await getSetlist(setlistId).catch(() => null) };
}
