/**
 * A library song the AI imports can come with warm candidates ("Maybe: ..."),
 * and a better candidate later takes the imported song's place in the set
 * instead of joining the end (`usePresentationSession`).
 */

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { handlers, conn } = vi.hoisted(() => {
  const handlers = new Map<string, ((raw: unknown) => void)[]>();
  return {
    handlers,
    conn: {
      status: "open",
      onMessage: (kind: string, cb: (raw: unknown) => void) => {
        const list = handlers.get(kind) ?? [];
        list.push(cb);
        handlers.set(kind, list);
        return () => handlers.set(kind, list.filter((h) => h !== cb));
      },
      onStatus: () => () => {},
      request: async () => ({}),
    },
  };
});

vi.mock("@/lib/sidecarConnection", () => ({
  getSharedConnection: () => Promise.resolve(conn),
}));

vi.mock("@/lib/recordingClient", () => ({
  useRecordingSession: () => ({ notifySlideChange: vi.fn(), updateSetlistContent: vi.fn() }),
}));

const item = (id: string, song: string) => ({
  id, kind: "song", song_id: song, slides_override: null,
  song: { id: song, title: song, body_text: "[Verse 1]\nA line of words", slide_order: null },
});
let setlist = { id: "s1", items: [item("i0", "hymn"), item("i1", "quoting")] };
const addSetlistItem = vi.fn(() => Promise.resolve("i2"));
const reorderSetlist = vi.fn(() => Promise.resolve());
const removeSetlistItem = vi.fn(() => {
  setlist = { id: "s1", items: [item("i0", "hymn"), item("i2", "surrender")] };
  return Promise.resolve();
});
vi.mock("@/lib/tauri", () => ({
  markSetlistUsed: () => Promise.resolve(),
  getSetlist: () => Promise.resolve(setlist),
  addSetlistItem: (...a: unknown[]) => addSetlistItem(...(a as [])),
  reorderSetlist: (...a: unknown[]) => reorderSetlist(...(a as [])),
  removeSetlistItem: (...a: unknown[]) => removeSetlistItem(...(a as [])),
}));

import { usePresentationSession } from "@/lib/presentation/usePresentationSession";

function broadcast(kind: string, raw: unknown) {
  act(() => (handlers.get(kind) ?? []).forEach((h) => h(raw)));
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

async function setup() {
  const jumpTo = vi.fn();
  const onSetlistMutated = vi.fn();
  const hook = renderHook(() =>
    usePresentationSession({
      setlistId: "s1",
      setlistContent: { items: [] },
      recordingEnabled: false,
      itemIdx: 1,
      slideIdx: 3,
      jumpTo,
      itemCount: 2,
      onSetlistMutated,
    }),
  );
  await flush();
  broadcast("ai_status", {
    kind: "ai_status", mode: "active", state: "tracking",
    last_decision_t_seconds: null, last_override_t_seconds: null,
  });
  return { ...hook, jumpTo };
}

const imported = (over: object) => ({
  kind: "import_library_song", item_idx: 1, slide_idx: 1, section_key: "", score: 0.5,
  runner_up_score: 0.1, query: "", reason: "spontaneous", source: "ai", ...over,
});

describe("warm candidates for an imported song", () => {
  beforeEach(() => {
    handlers.clear();
    setlist = { id: "s1", items: [item("i0", "hymn"), item("i1", "quoting")] };
    addSetlistItem.mockClear();
    reorderSetlist.mockClear();
    removeSetlistItem.mockClear();
  });

  it("a better match takes the imported song's place, not the end of the set", async () => {
    const { result, jumpTo } = await setup();
    broadcast("import_library_song", imported({
      song_id: "surrender", title: "I Surrender All", slide_idx: 4, replaces_song_id: "quoting",
      maybe: [{ song_id: "quoting", title: "Shore Medley" }],
    }));
    await flush();
    expect(addSetlistItem).toHaveBeenCalledWith("s1", "surrender");
    expect(reorderSetlist).toHaveBeenCalledWith("s1", ["i0", "i2"]);
    expect(removeSetlistItem).toHaveBeenCalledWith("s1", "i1");
    expect(jumpTo).toHaveBeenCalledWith(1, 4);
    expect(result.current.maybeBySong).toEqual({ surrender: [{ song_id: "quoting", title: "Shore Medley" }] });
  });

  it("the maybes go once the AI is sure", async () => {
    const { result } = await setup();
    broadcast("import_candidates", {
      kind: "import_candidates", song_id: "quoting", maybe: [{ song_id: "surrender", title: "I Surrender All" }],
    });
    expect(result.current.maybeBySong).toEqual({ quoting: [{ song_id: "surrender", title: "I Surrender All" }] });
    broadcast("import_candidates", { kind: "import_candidates", song_id: "quoting", maybe: [] });
    expect(result.current.maybeBySong).toEqual({});
  });
});
