/** Leaders online: their commands answered, and an AI jump that waits for them. */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { steadyNow } from "@/lib/steadyNow";
import { hostedRoom } from "@/lib/band/hostedRoom";
import { useBandHost } from "@/lib/band/useBandHost";
import { useJumpHold } from "@/lib/presentation/jumpHold";
import { buildContext } from "@/lib/presentation/state";
import { ToastProvider } from "@/lib/toast";
import type { SetlistDetail } from "@/lib/tauri";

const song = { id: "s1", title: "Song", body_text: "[Verse 1]\nla\n\nlo", slide_order: null };
const ctx = buildContext({
  id: "sl", name: "Sunday", created_at: 0, last_used_at: null,
  items: [{ id: "it1", setlist_id: "sl", kind: "song", order: 0, song_id: "s1", slides_override: null, song }],
} as unknown as SetlistDetail);

let command: (c: unknown) => void = () => undefined;
const jumpTo = vi.fn();
const toggleBlank = vi.fn();
let blankMode = "none";
let extra: object = {};
const tell = vi.spyOn(hostedRoom, "tell");
beforeEach(() => {
  jumpTo.mockClear();
  tell.mockClear();
  vi.spyOn(hostedRoom, "setCommandHandler").mockImplementation((h) => void (command = (h ?? (() => undefined)) as typeof command));
});
afterEach(cleanup);

function host() {
  return renderHook(
    () => {
      const jumpHold = useJumpHold();
      useBandHost({ ctx, itemIdx: 0, slideIdx: 0, blankMode, jumpTo, toggleBlank, jumpHold, ...extra } as never);
      return jumpHold;
    },
    { wrapper: ToastProvider },
  );
}
const answers = () => tell.mock.calls.filter(([kind]) => kind === "answer").map(([, data]) => data);

it("does a command once, says no to a late one or one for a song that's gone, and tells the time", () => {
  host();
  const go = { kind: "go_to_slide", itemId: "it1", slideIdx: 1 };
  act(() => command({ ...go, ask: { id: "a", at: steadyNow() } }));
  act(() => command({ ...go, ask: { id: "a", at: steadyNow() } }));
  act(() => command({ ...go, ask: { id: "b", at: steadyNow() - 4000 } }));
  act(() => command({ kind: "go_to_song", itemId: "gone", ask: { id: "c" } }));
  act(() => command({ kind: "clock", ask: { id: "d" } }));
  expect(jumpTo).toHaveBeenCalledTimes(1);
  expect(answers()).toMatchObject([
    { id: "a", ok: true },
    { id: "b", ok: false, why: "late" },
    { id: "c", ok: false, why: "gone" },
    { id: "d", ok: true, now: expect.any(Number) },
  ]);
  // a page from before this: done, with nobody to answer
  act(() => command(go));
  expect(jumpTo).toHaveBeenCalledTimes(2);
  expect(answers()).toHaveLength(4);
});

it("lets an AI jump wait only for a leader who's connected", () => {
  let state = { org: null, connection: "live" as const, clients: 1, leaders: 1 } as ReturnType<typeof hostedRoom.getState>;
  vi.spyOn(hostedRoom, "getState").mockImplementation(() => state);
  let changed = () => {};
  vi.spyOn(hostedRoom, "subscribe").mockImplementation((l) => ((changed = l), () => true));
  const { result } = host();
  const go = vi.fn();
  const ask = () => act(() => void result.current.offer({ key: "s1", title: "Song", words: "la", go, stop: () => undefined }));
  ask();
  expect(result.current.notice).not.toBeNull();
  // what the microphone heard stays in the building
  expect(tell).toHaveBeenLastCalledWith("jump_hold", expect.objectContaining({ title: "Song", words: "" }));
  const id = result.current.notice!.id;
  act(() => command({ kind: "jump_answer", id, go: true, ask: { id: "e" } }));
  expect(go).toHaveBeenCalledTimes(1);
  expect(tell).toHaveBeenCalledWith("jump_hold", null);
  state = { ...state, connection: "connecting" } as typeof state;
  act(() => changed());
  ask();
  expect(result.current.notice).toBeNull();
});

it("two taps on Show that come together show the words, not blank them again", () => {
  blankMode = "black";
  host();
  act(() => {
    command({ kind: "set_blank", on: false });
    command({ kind: "set_blank", on: false });
  });
  expect(toggleBlank.mock.calls).toEqual([["black"]]);
  blankMode = "none";
});

it("doesn't take a blank for a projector ProPresenter has", () => {
  extra = { beside: "following" };
  host();
  toggleBlank.mockClear();
  act(() => command({ kind: "set_blank", on: true, ask: { id: "p", at: steadyNow() } }));
  expect(toggleBlank).not.toHaveBeenCalled();
  expect(answers().at(-1)).toMatchObject({ id: "p", ok: false });
  extra = {};
});

it("a song added to go to now gives way to a tap made while it was added", async () => {
  let move = 0;
  let added: (id: string) => void = () => undefined;
  extra = { lastMove: () => move, addSong: () => new Promise((r) => (added = r)) };
  host();
  const add = { kind: "add_song", songId: "s1", when: "now" };
  act(() => command(add));
  move = 1; // someone taps a slide
  await act(async () => added("it1"));
  expect(jumpTo).not.toHaveBeenCalled();
  act(() => command(add));
  await act(async () => added("it1"));
  expect(jumpTo.mock.calls).toEqual([[0, 0]]);
  extra = {};
});

it("a tap held up on the way gives way to a newer one made elsewhere, but not to the same leader's last", () => {
  let move = 0;
  let movedAt = Number.NEGATIVE_INFINITY;
  extra = { lastMove: () => move, lastMoveAt: () => movedAt };
  jumpTo.mockImplementation(() => {
    move += 1;
    movedAt = steadyNow();
  });
  host();
  const now = steadyNow();
  const go = (id: string, slideIdx: number, at: number) => act(() => command({ kind: "go_to_slide", itemId: "it1", slideIdx, ask: { id, at } }));
  // two together after a stall: both count
  go("a", 1, now - 1500);
  go("b", 0, now - 1000);
  expect(jumpTo).toHaveBeenCalledTimes(2);
  // the operator clicks, then a tap from before that gets here
  move += 1;
  movedAt = now;
  go("c", 1, now - 900);
  expect(jumpTo).toHaveBeenCalledTimes(2);
  expect(answers().at(-1)).toMatchObject({ id: "c", ok: false, why: "newer" });
  go("d", 1, now + 10);
  expect(jumpTo).toHaveBeenCalledTimes(3);
  // the same for blank
  act(() => command({ kind: "set_blank", on: true, ask: { id: "e", at: now } }));
  act(() => command({ kind: "set_blank", on: false, ask: { id: "f", at: now - 900 } }));
  expect(answers().at(-1)).toMatchObject({ id: "f", ok: false, why: "newer" });
  jumpTo.mockReset();
  extra = {};
});

it("a tap dated ahead doesn't shut out the ones after it", () => {
  host();
  const go = (id: string, slideIdx: number, at: number) => act(() => command({ kind: "go_to_slide", itemId: "it1", slideIdx, ask: { id, at } }));
  go("a", 1, steadyNow() + 600_000); // the laptop slept, and the phone's idea of its clock ran on
  go("b", 0, steadyNow());
  expect(jumpTo).toHaveBeenCalledTimes(2);
  act(() => command({ kind: "set_blank", on: true, ask: { id: "c", at: steadyNow() + 600_000 } }));
  act(() => command({ kind: "set_blank", on: false, ask: { id: "d", at: steadyNow() } }));
  expect(answers().every((a) => (a as { ok: boolean }).ok)).toBe(true);
});
