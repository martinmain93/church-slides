/** Handing the projector to ProPresenter and back: what the operator's screen
 * does with what `propresenter.rs` tells it. */

import { act, render, renderHook, screen } from "@testing-library/react";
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

import { ProPresenterNotice } from "@/components/presentation/ProPresenterControls";
import type { PresentationActions } from "@/lib/presentation/hook";
import type { PresentationItem } from "@/lib/presentation/state";
import { PROPRESENTER_STATE_EVENT, PROPRESENTER_TEXT_EVENT, useKeysFor, useProPresenter, type ProPresenterApi } from "@/lib/propresenter/useProPresenter";

const song = (itemId: string, ...lyrics: string[]) =>
  ({
    itemId,
    kind: "song",
    slides: ["", ...lyrics].map((l, i) => ({ section: { type: "verse", number: i }, lyrics: l })),
  }) as unknown as PresentationItem;
const A1 = "Over the mountain the sun is rising";
const A2 = "Under the starlight the fields are sleeping";
const B1 = "Amazing grace how sweet the sound";
const B2 = "Through many dangers toils and snares";
const items = [song("a", A1, A2), song("b", B1, B2)];

const tell = (name: string, payload: unknown) => act(() => listeners.get(name)?.({ payload }));
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const say = async (text: string | null, first = false) => {
  tell(PROPRESENTER_TEXT_EVENT, { text, next: null, first });
  await settle();
};
const shows = () => invoke.mock.calls.filter(([c]) => c === "propresenter_show").map(([, a]) => a as { item: number; slide: number });

/** ProPresenter with a notice, then the same songs. It answers like the real
 * one: it goes there, then reports the slide. */
let obeys = true;
/** Someone at ProPresenter has just gone here. */
let movedTo: string | null | undefined;
/** The item of its playlist that's up. */
let itemUp: number | null = null;
/** How it answers the next moves, before `obeys` decides. */
let outcomes: string[] = [];
function answer(cmd: unknown, _args?: unknown): Promise<unknown> {
  if (cmd === "propresenter_playlist") {
    return Promise.resolve({ id: "p", items: [["Welcome"], [A1, A2], [B1, B2]].map((slides, index) => ({ index, slides })), at: null });
  }
  if (cmd === "propresenter_show") {
    if (movedTo !== undefined) return Promise.resolve({ kind: "moved", text: movedTo, next: null });
    return Promise.resolve({ kind: outcomes.shift() ?? (obeys ? "there" : "missed") });
  }
  if (cmd === "propresenter_item") return Promise.resolve(itemUp);
  return Promise.resolve(undefined);
}

async function start(control = true) {
  const onChange = vi.fn();
  const onError = vi.fn();
  const jumpTo = vi.fn();
  const hook = renderHook(
    (p: { itemIdx: number; slideIdx: number }) => useProPresenter({ items, ...p, jumpTo, onChange, onError }),
    { initialProps: { itemIdx: 0, slideIdx: 1 } },
  );
  await settle();
  tell(PROPRESENTER_STATE_EVENT, { running: true, connected: true });
  if (control) act(() => hook.result.current.setControl(true));
  const go = async (itemIdx: number, slideIdx: number) => {
    hook.rerender({ itemIdx, slideIdx });
    await settle();
  };
  return { ...hook, go, jumpTo, onChange, onError };
}

beforeEach(() => {
  listeners.clear();
  obeys = true;
  movedTo = undefined;
  itemUp = null;
  outcomes = [];
  invoke.mockReset();
  invoke.mockImplementation(answer);
});

describe("useProPresenter", () => {
  it("listens before it asks, so the first answer isn't missed", async () => {
    let listening = false;
    invoke.mockImplementation(async (cmd: unknown) => {
      if (cmd === "propresenter_watch") listening = listeners.has(PROPRESENTER_TEXT_EVENT);
    });
    const { result } = await start();
    expect(listening).toBe(true);
    expect(result.current.running).toBe(true);
  });

  it("goes where ProPresenter goes, whichever has the projector, and doesn't send it back", async () => {
    const { result, go, jumpTo } = await start();
    await say("Through many dangers, toils and snares");
    expect(jumpTo).toHaveBeenCalledWith(1, 2);
    expect(result.current.linked).toBe(true);
    await go(1, 2);
    expect(shows()).toEqual([]);
    act(() => result.current.handOver());
    await say(A1);
    expect(jumpTo).toHaveBeenLastCalledWith(0, 1);
  });

  it("sends ProPresenter where our slides go, and isn't moved by its answer", async () => {
    const { go, jumpTo } = await start();
    await say(A1);
    await go(0, 2);
    await go(1, 1);
    expect(shows()).toMatchObject([{ item: 1, slide: 1 }, { item: 2, slide: 0 }]);
    await say(A2);
    await say(B1);
    expect(jumpTo).not.toHaveBeenCalled();
  });

  it("never touches ProPresenter until someone turns control on", async () => {
    const { result, go, jumpTo } = await start(false);
    await say(B1);
    expect(jumpTo).toHaveBeenCalledWith(1, 1);
    expect(result.current.linked).toBe(false);
    act(() => result.current.handOver());
    await go(1, 1);
    await go(1, 2);
    await go(0, 1);
    await say(A2);
    await say(null);
    const asked = invoke.mock.calls.map(([c]) => c);
    for (const c of ["propresenter_show", "propresenter_move", "propresenter_playlist"]) expect(asked).not.toContain(c);
  });

  it("moves nothing in ProPresenter by turning control on, and stops at once when it's off", async () => {
    const { result, go } = await start(false);
    await say(B1);
    await go(0, 2);
    act(() => result.current.setControl(true));
    await settle();
    expect(result.current.linked).toBe(true);
    expect(shows()).toEqual([]);
    await go(1, 1);
    await go(1, 2);
    expect(shows()).toHaveLength(1);
    act(() => result.current.setControl(false));
    await go(0, 1);
    expect(shows()).toHaveLength(1);
  });

  it("gives way to someone who has just moved ProPresenter", async () => {
    const { result, go, jumpTo } = await start();
    await say(A1);
    movedTo = B2;
    await go(0, 2);
    expect(jumpTo).toHaveBeenLastCalledWith(1, 2);
    await go(1, 2);
    movedTo = "Coffee after the service in the hall";
    await go(1, 1);
    expect(result.current.linked).toBe(false);
    expect(result.current.control).toBe(true);
  });

  it("reads the playlist once, not on every move", async () => {
    const { go } = await start();
    await say(A1);
    await go(0, 2);
    await go(1, 1);
    await go(1, 2);
    expect(invoke.mock.calls.filter(([c]) => c === "propresenter_playlist")).toHaveLength(1);
  });

  it("isn't still in control of a ProPresenter that's opened again", async () => {
    const { result } = await start();
    tell(PROPRESENTER_STATE_EVENT, { running: false, connected: false });
    tell(PROPRESENTER_STATE_EVENT, { running: true, connected: true });
    expect(result.current.control).toBe(false);
  });

  it("ends in the right place when its reports come late", async () => {
    const { go } = await start();
    await say(A1);
    await go(0, 2);
    await go(1, 1);
    await say(A2);
    await go(0, 2);
    expect(shows().at(-1)).toMatchObject({ item: 1, slide: 1 });
    expect(shows()).toHaveLength(3);
  });

  it("leaves ProPresenter alone on anything that isn't a song of ours", async () => {
    const { result, go, jumpTo } = await start();
    await go(0, 2);
    for (const other of ["Coffee after the service in the hall", null]) {
      await say(A2);
      expect(result.current.linked).toBe(true);
      await say(other);
      expect(result.current.linked).toBe(false);
      await go(0, 1);
      await go(0, 2);
    }
    expect(shows()).toEqual([]);
    expect(jumpTo).not.toHaveBeenCalled();
  });

  it("follows a song opened from ProPresenter's library, without claiming to control it", async () => {
    const { result, jumpTo } = await start();
    invoke.mockImplementation(async (cmd: unknown, args: unknown) => (cmd === "propresenter_playlist" ? null : answer(cmd, args)));
    await say(B1);
    expect(jumpTo).toHaveBeenCalledWith(1, 1);
    expect(result.current.linked).toBe(false);
  });

  it("stays in step over a song's own blank, and not over somebody's picture", async () => {
    const { result, go } = await start();
    const wait = () => act(async () => void (await new Promise((r) => setTimeout(r, 250))));
    await say(A1);
    itemUp = 1;
    await say("");
    await wait();
    expect(result.current.linked).toBe(true);
    itemUp = 0;
    await say(A1);
    await say("");
    await go(0, 2);
    expect(shows().at(-1)).toMatchObject({ within: 1 });
    await say("");
    await wait();
    expect(result.current.linked).toBe(false);
  });

  it("follows a one-word slide inside the song", async () => {
    const list = [song("h", A1, "Hallelujah", A2)];
    const jumpTo = vi.fn();
    renderHook(() => useProPresenter({ items: list, itemIdx: 0, slideIdx: 1, jumpTo, onChange: vi.fn(), onError: vi.fn() }));
    await settle();
    await say("Hallelujah!");
    expect(jumpTo).toHaveBeenCalledWith(0, 2);
    jumpTo.mockClear();
    await say("Amen");
    expect(jumpTo).not.toHaveBeenCalled();
  });

  it("isn't thrown back after a move that failed", async () => {
    const { result, go, jumpTo } = await start();
    await say(A1);
    outcomes = ["missed", "there"];
    await go(0, 2);
    await go(1, 1);
    expect(shows().at(-1)).toMatchObject({ expect: expect.arrayContaining([A1]) });
    expect(jumpTo).not.toHaveBeenCalled();
    expect(result.current.linked).toBe(true);
  });

  it("reads the playlist again, and goes, when a song was edited", async () => {
    const { result, go } = await start();
    await say(A1);
    outcomes = ["stale", "there"];
    await go(0, 2);
    expect(shows()).toHaveLength(2);
    expect(invoke.mock.calls.filter(([c]) => c === "propresenter_playlist")).toHaveLength(2);
    expect(result.current.linked).toBe(true);
  });

  it("keeps what someone chose while a move was on its way", async () => {
    const { go } = await start();
    await say(A1);
    let answered: (v: unknown) => void = () => undefined;
    invoke.mockImplementation((cmd: unknown, args: unknown) =>
      cmd === "propresenter_show" ? new Promise((r) => (answered = r)) : answer(cmd, args),
    );
    await go(0, 2);
    await say(B1);
    await go(1, 1);
    answered({ kind: "missed" });
    await settle();
    await go(1, 2);
    expect(shows().at(-1)).toMatchObject({ expect: expect.arrayContaining([B1]) });
  });

  it("goes on to the next time a chorus is sung", async () => {
    const list = [song("a", A1, B1, B2, A2, B1, B2)];
    invoke.mockImplementation(async (cmd: unknown, args: unknown) =>
      cmd === "propresenter_playlist"
        ? { id: "p", items: [{ index: 0, slides: [A1, B1, B2, A2, B1, B2] }], at: [0, 0] }
        : answer(cmd, args),
    );
    const hook = renderHook((p: { slideIdx: number }) => useProPresenter({ items: list, itemIdx: 0, ...p, jumpTo: vi.fn(), onChange: vi.fn(), onError: vi.fn() }), {
      initialProps: { slideIdx: 1 },
    });
    await settle();
    act(() => hook.result.current.setControl(true));
    await say(A1);
    for (const slideIdx of [2, 3, 4, 5, 6]) {
      hook.rerender({ slideIdx });
      await settle();
    }
    expect(shows().map((s) => s.slide)).toEqual([1, 2, 3, 4, 5]);
  });

  it("goes to the slide ProPresenter has up when it's handed the projector", async () => {
    const { result, jumpTo } = await start(false);
    await say(B2, true);
    expect(jumpTo).not.toHaveBeenCalled();
    act(() => result.current.handOver());
    await settle();
    expect(jumpTo).toHaveBeenCalledWith(1, 2);
  });

  it("doesn't move the room for a slide that was up before we were listening", async () => {
    const { result, jumpTo } = await start(false);
    await say(B2, true);
    expect(jumpTo).not.toHaveBeenCalled();
    expect(result.current.linked).toBe(false);
  });

  it("goes where ProPresenter is after a dropped connection, once it's in control", async () => {
    const { result, jumpTo } = await start();
    await say(A1);
    tell(PROPRESENTER_STATE_EVENT, { running: true, connected: false });
    tell(PROPRESENTER_STATE_EVENT, { running: true, connected: true });
    await say(B1, true);
    expect(jumpTo).toHaveBeenLastCalledWith(1, 1);
    expect(result.current.linked).toBe(true);
  });

  it("stops, and says so, when ProPresenter keeps going somewhere else", async () => {
    const { result, go, onError } = await start();
    await say(A1);
    obeys = false;
    await go(0, 2);
    expect(result.current.linked).toBe(true);
    await go(1, 1);
    expect(result.current.linked).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
    await say(A1);
    expect(result.current.control).toBe(false);
  });

  it("comes back by itself when ProPresenter closes", async () => {
    const { result } = await start();
    act(() => result.current.handOver());
    tell(PROPRESENTER_STATE_EVENT, { running: false, connected: false });
    expect(result.current.linked).toBe(false);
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
    const { result } = renderHook(() => useKeysFor(ours, true, true, move));
    result.current.nextSlide();
    result.current.prevSlide();
    result.current.nextSong();
    result.current.toggleBlank("black");
    result.current.jumpTo(0, 1);
    expect(move.mock.calls).toEqual([[true], [false]]);
    for (const f of Object.values(ours)) expect(f).not.toHaveBeenCalled();
  });

  it("keeps the keys ours without control, except the blank", () => {
    const { result } = renderHook(() => useKeysFor(ours, true, false, vi.fn()));
    result.current.toggleBlank("black");
    expect(ours.toggleBlank).not.toHaveBeenCalled();
    result.current.nextSlide();
    expect(ours.nextSlide).toHaveBeenCalled();
  });
});

describe("ProPresenterNotice", () => {
  const pp = { running: true, connected: true, showing: false, linked: true, control: true } as ProPresenterApi;

  it("says so for as long as control is on, and louder when it's the AI", () => {
    const setControl = vi.fn();
    const on = { ...pp, setControl };
    const { rerender } = render(<ProPresenterNotice pp={on} aiMoves={false} onControl={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toContain("Church Slides is controlling ProPresenter's slides");
    rerender(<ProPresenterNotice pp={{ ...on, linked: false, showing: true }} aiMoves={false} onControl={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toContain("Waiting:");
    expect(screen.getByRole("status").textContent).toContain("clicker and arrow keys still move it");
    screen.getByRole("button", { name: "Stop controlling" }).click();
    expect(setControl).toHaveBeenCalledWith(false);
    rerender(<ProPresenterNotice pp={on} aiMoves onControl={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toContain("The AI is controlling ProPresenter's slides");
    expect(screen.getByRole("button", { name: "Stop the AI" })).toBeTruthy();
  });

  it("only offers control, and says it's leaving ProPresenter alone, while that's off", () => {
    const onControl = vi.fn();
    render(<ProPresenterNotice pp={{ ...pp, showing: true, control: false, linked: false }} aiMoves onControl={onControl} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("leaves its slides alone");
    screen.getByRole("button", { name: "Control ProPresenter…" }).click();
    expect(onControl).toHaveBeenCalled();
  });
});
