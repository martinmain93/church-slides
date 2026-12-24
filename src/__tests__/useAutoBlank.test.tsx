/**
 * The screen blanks while nobody is singing — the engine has said so for a
 * long time, and until this hook nothing on screen listened.
 */

import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { handlers, statuses, conn } = vi.hoisted(() => {
  const statuses: ((s: string) => void)[] = [];
  const handlers = new Map<string, ((raw: unknown) => void)[]>();
  return {
    handlers,
    statuses,
    conn: {
      status: "open",
      onMessage: (kind: string, cb: (raw: unknown) => void) => {
        handlers.set(kind, [...(handlers.get(kind) ?? []), cb]);
        return () => {};
      },
      onStatus: (cb: (s: string) => void) => {
        statuses.push(cb);
        return () => {};
      },
      request: async () => ({}),
    },
  };
});

vi.mock("@/lib/sidecarConnection", () => ({
  getSharedConnection: () => Promise.resolve(conn),
}));

import { hostedRoom } from "@/lib/band/hostedRoom";
import { useBandHost } from "@/lib/band/useBandHost";
import { buildContext } from "@/lib/presentation/state";
import { useAutoBlank } from "@/lib/presentation/useAutoBlank";
import { useLiftBlankOnMove } from "@/lib/presentation/usePresentationSession";
import { resetSingingState } from "@/lib/singingState";
import type { SetlistDetail } from "@/lib/tauri";
import { ToastProvider } from "@/lib/toast";

async function connected() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function singing(blanking: boolean) {
  act(() =>
    (handlers.get("singing_state") ?? []).forEach((h) =>
      h({ singing: !blanking, reason: blanking ? "silence" : "singing", blanking, score: 0.9 }),
    ),
  );
}

beforeEach(async () => {
  await connected();
  act(() => resetSingingState());
});

describe("a leader's tap", () => {
  // As both service views wire it: the band's commands, the lifting move, and the screen.
  it.each([
    ["none", "none"],
    ["black", "black"], // the operator's own blank stays up
  ] as const)("under an automatic blank, with the operator's at %s, leaves %s", (manual, after) => {
    let command: (c: unknown) => void = () => undefined;
    vi.spyOn(hostedRoom, "setCommandHandler").mockImplementation((h) => void (command = (h ?? (() => undefined)) as typeof command));
    const jumpTo = vi.fn();
    const actions = { nextSlide: vi.fn(), prevSlide: vi.fn(), nextSong: vi.fn(), prevSong: vi.fn(), jumpTo, toggleBlank: vi.fn(), reset: vi.fn() };
    const song = { id: "s1", title: "Song", body_text: "[Verse 1]\nla\n\nlo", slide_order: null };
    const ctx = buildContext({
      id: "sl", name: "Sunday", created_at: 0, last_used_at: null,
      items: [{ id: "it1", setlist_id: "sl", kind: "song", order: 0, song_id: "s1", slides_override: null, song }],
    } as unknown as SetlistDetail);
    const { result } = renderHook(
      () => {
        const screen = useAutoBlank(manual, true, false);
        const leader = useLiftBlankOnMove(actions, "none", screen.lift);
        useBandHost({ ctx, itemIdx: 0, slideIdx: 0, blankMode: screen.blankMode, jumpTo: leader.jumpTo, toggleBlank: actions.toggleBlank } as never);
        return screen;
      },
      { wrapper: ToastProvider },
    );
    singing(true);
    expect(result.current.blankMode).toBe("black");
    act(() => command({ kind: "go_to_slide", itemId: "it1", slideIdx: 1 }));
    expect(jumpTo).toHaveBeenCalledWith(0, 1);
    expect(result.current.blankMode).toBe(after);
    expect(actions.toggleBlank).not.toHaveBeenCalled();
  });
});

describe("a leader's Show", () => {
  it.each([[["show"]], [["blank", "show"]]])("brings the words back from an automatic blank (%s)", (taps) => {
    let command: (c: unknown) => void = () => undefined;
    vi.spyOn(hostedRoom, "setCommandHandler").mockImplementation((h) => void (command = (h ?? (() => undefined)) as typeof command));
    const ctx = buildContext({ id: "sl", name: "Sunday", created_at: 0, last_used_at: null, items: [] } as unknown as SetlistDetail);
    const { result } = renderHook(
      () => {
        const [manual, setManual] = useState<"none" | "black" | "white">("none");
        const screen = useAutoBlank(manual, true, false);
        useBandHost({ ctx, itemIdx: 0, slideIdx: 0, blankMode: manual, jumpTo: vi.fn(), liftBlank: screen.lift,
          toggleBlank: (m: "black" | "white") => setManual((now) => (now === m ? "none" : m)) } as never);
        return screen;
      },
      { wrapper: ToastProvider },
    );
    singing(true);
    expect(result.current.blankMode).toBe("black");
    act(() => taps.forEach((t) => command({ kind: "set_blank", on: t === "blank" })));
    expect(result.current.blankMode).toBe("none");
  });
});

describe("useAutoBlank", () => {
  it("brings the words back when the engine is lost", () => {
    const { result } = renderHook(() => useAutoBlank("none", true, false));
    singing(true);
    expect(result.current.blankMode).toBe("black");
    act(() => statuses.forEach((h) => h("closed")));
    expect(result.current.blankMode).toBe("none");
  });
  it("blanks while the engine says nobody is singing, and comes back", () => {
    const { result } = renderHook(() => useAutoBlank("none", true, false));
    expect(result.current).toMatchObject({ blankMode: "none", auto: false });
    singing(true);
    expect(result.current).toMatchObject({ blankMode: "black", auto: true });
    singing(false);
    expect(result.current.blankMode).toBe("none");
  });

  it("a person's move shows the words, until someone has sung and stopped again", () => {
    const { result } = renderHook(() => useAutoBlank("none", true, false));
    act(() => result.current.lift()); // nothing to lift: the next silence still blanks
    singing(true);
    expect(result.current.blankMode).toBe("black");
    act(() => result.current.lift());
    expect(result.current).toMatchObject({ blankMode: "none", auto: false });
    singing(true);
    expect(result.current.blankMode).toBe("none");
    singing(false);
    singing(true);
    expect(result.current.blankMode).toBe("black");
  });

  it.each(["black", "white"] as const)("taking a %s blank off shows the words, though the room has gone quiet under it", (mode) => {
    const { result, rerender } = renderHook(({ manual }: { manual: "none" | "black" | "white" }) => useAutoBlank(manual, true, false), {
      initialProps: { manual: mode as "none" | "black" | "white" },
    });
    singing(true);
    expect(result.current.blankMode).toBe(mode);
    rerender({ manual: "none" });
    expect(result.current).toMatchObject({ blankMode: "none", auto: false });
    singing(false);
    singing(true);
    expect(result.current.blankMode).toBe("black"); // the next silence still does
  });

  it("only while the AI is driving", () => {
    const { result } = renderHook(() => useAutoBlank("none", false, false));
    singing(true);
    expect(result.current.blankMode).toBe("none");
  });

  it("never over a passage a person put up — reading it aloud is the point", () => {
    const { result } = renderHook(() => useAutoBlank("none", true, true));
    singing(true);
    expect(result.current.blankMode).toBe("none");
  });

  it("the operator's own blank wins, and is not reported as automatic", () => {
    const { result } = renderHook(() => useAutoBlank("white", true, false));
    singing(true);
    expect(result.current).toMatchObject({ blankMode: "white", auto: false });
  });
});
