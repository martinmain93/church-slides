import { expect, it, vi } from "vitest";
import type { SetlistDetail } from "@/core/library";
import { resolvePassages } from "@/lib/scripture/client";
import { fillMissingVerses, preparedSlideFor } from "@/lib/scripture/prepared";
import { setSetlistItemContent, setSetlistItemSlides } from "@/lib/tauri";
import { scriptureSlides } from "@/lib/serviceItems";

vi.mock("@/lib/scripture/client", () => ({ resolvePassages: vi.fn() }));
vi.mock("@/lib/tauri", () => ({
  getSettings: async () => ({ scripture: { translation: "web" } }),
  setSetlistItemContent: vi.fn(), setSetlistItemSlides: vi.fn(),
}));

it("fills an existing chapter-only phone reading and finds its verses on the slides", async () => {
  const service: SetlistDetail = { id: "s", name: "Sunday", created_at: 1, last_used_at: null, items: [
    { id: "r", setlist_id: "s", kind: "scripture", position: 0, song_id: null, song: null, slides_override: null, content: '{"reference":"Psalm 23"}' },
  ] };
  const verses = [{ ref: "Psalm 23:1", text: "First test line." }, { ref: "Psalm 23:2", text: "Second test line." }];
  vi.mocked(resolvePassages).mockResolvedValue({
    byReference: new Map([["Psalm 23:1-999", { reference: "Psalm 23:1–2", translation: "web", verses, text: "" }]]),
    errors: new Map(),
  });
  expect(await fillMissingVerses(service)).toBe(true);
  expect(resolvePassages).toHaveBeenCalledWith(["Psalm 23:1-999"], "web");
  const content = { reference: "Psalm 23", translation: "web", verses };
  expect(setSetlistItemContent).toHaveBeenCalledWith("s", "r", content);
  const slides = scriptureSlides(content, 20).map((lyrics) => ({ lyrics }));
  const items = [{ kind: "scripture", content: JSON.stringify(content), slides }];
  expect(preparedSlideFor(items, "Psalm 23:2")).toEqual({ itemIdx: 0, slideIdx: 1 });
  expect(preparedSlideFor(items, "Psalm 23:3")).toBeNull();
});

it("keeps a verse-range lookup specific and replaces an old placeholder only on success", async () => {
  const service: SetlistDetail = { id: "s", name: "Sunday", created_at: 1, last_used_at: null, items: [
    { id: "r", setlist_id: "s", kind: "scripture", position: 0, song_id: null, song: null, slides_override: "[]", content: '{"reference":"Psalm 23:2-3","translation":"kjv"}' },
  ] };
  vi.mocked(resolvePassages).mockResolvedValueOnce({ byReference: new Map(), errors: new Map() });
  expect(await fillMissingVerses(service)).toBe(false);
  expect(setSetlistItemSlides).not.toHaveBeenCalled();
  const verses = [{ ref: "Psalm 23:2", text: "Second test line." }, { ref: "Psalm 23:3", text: "Third test line." }];
  const passage = { reference: "Psalm 23:2–3", translation: "kjv", verses, text: "" };
  vi.mocked(resolvePassages).mockResolvedValueOnce({ byReference: new Map([["Psalm 23:2-3", passage]]), errors: new Map() });
  expect(await fillMissingVerses(service)).toBe(true);
  expect(resolvePassages).toHaveBeenLastCalledWith(["Psalm 23:2-3"], "kjv");
  expect(setSetlistItemContent).toHaveBeenLastCalledWith("s", "r", { reference: passage.reference, translation: "kjv", verses });
  expect(setSetlistItemSlides).toHaveBeenLastCalledWith("s", "r", null);
});
