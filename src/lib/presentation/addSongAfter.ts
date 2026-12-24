/**
 * Put a library song into the running service, after the item that's up.
 *
 * The order comes from the saved service, not the one the view was drawn
 * from: another computer may have taken an item out meanwhile, and an order
 * naming an item that's gone is refused.
 */

import { addSetlistItem, getSetlist, reorderSetlist, type SetlistDetail, type SetlistItemWithSong } from "@/lib/tauri";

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

/**
 * The saved service, for a view to show. When another computer took out the
 * item that's up, it keeps its place in this view: the room is singing it,
 * and the song that moved into its place would land on the screen. It goes
 * with the next change after the screen has left it.
 *
 * `removed` is an item taken out here, on purpose: that one does go.
 */
export function keepOnScreen(
  fresh: SetlistDetail,
  shown: SetlistItemWithSong[],
  upId: string | undefined,
  removed?: string,
): SetlistDetail {
  const at = shown.findIndex((i) => i.id === upId);
  const up = shown[at];
  if (!up || up.id === removed || fresh.items.some((i) => i.id === up.id)) return fresh;
  const before = shown.slice(0, at).reverse().find((s) => fresh.items.some((i) => i.id === s.id));
  const items = [...fresh.items];
  items.splice(before ? items.findIndex((i) => i.id === before.id) + 1 : 0, 0, up);
  return { ...fresh, items };
}

/** The items the saved service has: a kept one (`keepOnScreen`) isn't among them. */
export async function savedIds(setlistId: string): Promise<Set<string>> {
  return new Set((await getSetlist(setlistId))?.items.map((i) => i.id));
}
