import { beforeEach, describe, expect, it, vi } from "vitest";

const { addSetlistItem, getSetlist, reorderSetlist } = vi.hoisted(() => ({ addSetlistItem: vi.fn(), getSetlist: vi.fn(), reorderSetlist: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ addSetlistItem, getSetlist, reorderSetlist }));

import { addSongAfter } from "@/lib/presentation/addSongAfter";

/** The saved service, which refuses an order that doesn't name exactly its items. */
let saved: string[];
beforeEach(() => {
  saved = ["a", "b", "c"];
  addSetlistItem.mockReset().mockImplementation(async () => (saved.push("new"), "new"));
  getSetlist.mockReset().mockImplementation(async () => ({ items: saved.map((id) => ({ id })) }));
  reorderSetlist.mockReset().mockImplementation(async (_s: string, ids: string[]) => {
    if ([...ids].sort().join() !== [...saved].sort().join()) throw new Error("not this service's items");
    saved = ids;
  });
});

describe("adding a song to the running service", () => {
  it.each([
    ["a", ["a", "new", "b", "c"]],
    ["c", ["a", "b", "c", "new"]],
    ["gone", ["a", "b", "c", "new"]], // another computer took it out
    [undefined, ["a", "b", "c", "new"]],
  ])("after %s", async (after, order) => {
    const { itemId, fresh } = await addSongAfter("s", "song", after);
    expect(itemId).toBe("new");
    expect(fresh?.items.map((i) => i.id)).toEqual(order);
  });

  it("isn't called a failure once it's in, only not placed", async () => {
    reorderSetlist.mockRejectedValue(new Error("no"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await addSongAfter("s", "song", "a")).itemId).toBe("new");
    expect(saved).toEqual(["a", "b", "c", "new"]);
    quiet.mockRestore();
  });
});
