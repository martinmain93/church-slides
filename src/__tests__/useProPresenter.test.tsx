/** Handing the projector to ProPresenter and back: what the operator's screen
 * does with what `propresenter.rs` tells it. */

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listeners, invoke } = vi.hoisted(() => ({
  listeners: new Map<string, (e: { payload: unknown }) => void>(),
  invoke: vi.fn((..._args: unknown[]) => Promise.resolve() as Promise<unknown>),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, cb: (e: { payload: unknown }) => void) => {
    listeners.set(name, cb);
    return () => listeners.delete(name);
  },
}));
vi.mock("@/lib/invoke", () => ({ isInTauri: () => true, invoke }));

import type { PresentationActions } from "@/lib/presentation/hook";
import type { PresentationItem } from "@/lib/presentation/state";
import { PROPRESENTER_STATE_EVENT, PROPRESENTER_TEXT_EVENT, useKeysFor, useProPresenter } from "@/lib/propresenter/useProPresenter";

const song = (itemId: string, ...lyrics: string[]) =>
  ({
    itemId,
    kind: "song",
    slides: ["", ...lyrics].map((l, i) => ({ section: { type: "verse", number: i }, lyrics: l })),
  }) as unknown as PresentationItem;
const first = song("a", "Over the mountain the sun is rising", "Under the starlight the fields are sleeping");
const second = song("b", "Amazing grace how sweet the sound", "Through many dangers toils and snares");

const tell = (name: string, payload: unknown) => act(() => listeners.get(name)?.({ payload }));
const say = (words: string) => tell(PROPRESENTER_TEXT_EVENT, words);

async function start() {
  const onChange = vi.fn();
  const onError = vi.fn();
  const hook = renderHook(
    (p: { items: PresentationItem[] }) => useProPresenter({ items: p.items, itemIdx: 0, slideIdx: 1, onChange, onError }),
    { initialProps: { items: [first, second] } },
  );
  await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  tell(PROPRESENTER_STATE_EVENT, { running: true, connected: false });
  return { ...hook, onChange, onError };
}

beforeEach(() => {
  listeners.clear();
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
});

describe("useProPresenter", () => {
  it("listens before it asks, so the first answer isn't missed", async () => {
    let listening = false;
    invoke.mockImplementation(async (cmd: unknown) => {
      if (cmd === "propresenter_watch") listening = listeners.has(PROPRESENTER_STATE_EVENT);
    });
    const { result } = await start();
    expect(listening).toBe(true);
    expect(result.current.running).toBe(true);
  });

  it("follows the songs on ProPresenter's screen, and stays put on anything else", async () => {
    const { result, rerender } = await start();
    act(() => result.current.handOver());
    expect(invoke).toHaveBeenCalledWith("set_audience_aside", { aside: true });
    expect(result.current.place).toBeNull();
    say("Through many dangers, toils and snares");
    expect(result.current.place).toEqual({ itemIdx: 1, slideIdx: 2 });
    say("Coffee after the service in the hall");
    expect(result.current.place).toEqual({ itemIdx: 1, slideIdx: 2 });
    // The songs change order meanwhile.
    rerender({ items: [second, first] });
    expect(result.current.place).toEqual({ itemIdx: 0, slideIdx: 2 });
    act(() => result.current.forget());
    expect(result.current.place).toBeNull();
  });

  it("goes back to our own place on taking it back, and ignores late words", async () => {
    const { result, onChange } = await start();
    act(() => result.current.handOver());
    say("Amazing grace how sweet the sound");
    act(() => result.current.takeBack());
    say("Amazing grace how sweet the sound");
    expect(result.current.place).toBeNull();
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it("comes back by itself when ProPresenter closes", async () => {
    const { result } = await start();
    act(() => result.current.handOver());
    tell(PROPRESENTER_STATE_EVENT, { running: false, connected: false });
    expect(result.current.showing).toBe(false);
    expect(invoke).toHaveBeenCalledWith("set_audience_aside", { aside: false });
  });

  it("stays, and says why, when ProPresenter has nothing on the projector", async () => {
    const { result, onError } = await start();
    invoke.mockImplementation(async (cmd: unknown, args: unknown) => {
      if (cmd === "set_audience_aside" && (args as { aside: boolean }).aside) throw "propresenter-not-showing";
    });
    await act(async () => result.current.handOver());
    expect(result.current.showing).toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("isn't showing on the projector"));
  });
});

describe("useKeysFor", () => {
  const ours = Object.fromEntries(
    ["nextSlide", "prevSlide", "nextSong", "prevSong", "jumpTo", "toggleBlank", "reset"].map((k) => [k, vi.fn()]),
  ) as unknown as PresentationActions;

  it("sends next and previous to ProPresenter while it's showing, and nothing to us", () => {
    const move = vi.fn();
    const { result } = renderHook(() => useKeysFor(ours, true, move));
    result.current.nextSlide();
    result.current.prevSlide();
    result.current.nextSong();
    result.current.toggleBlank("black");
    result.current.jumpTo(0, 1);
    expect(move.mock.calls).toEqual([[true], [false]]);
    for (const f of Object.values(ours)) expect(f).not.toHaveBeenCalled();
  });
});
