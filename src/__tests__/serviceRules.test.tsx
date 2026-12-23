/**
 * A person's move against the AI's, through the real controller and session:
 * messages in, slide out (`core/room.ts`).
 *
 * With SERVICE_TRACES=<a folder filled by `run_follower_eval.py --capture`> it
 * also plays those recorded services through the old rules and the new: the
 * same slides at the same times, and with someone clicking too, the same but
 * for the AI moves that would have undone a click.
 */
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { handlers, conn, library } = vi.hoisted(() => {
  const handlers = new Map<string, ((raw: unknown) => void)[]>();
  return {
    handlers,
    library: { add: null as null | (() => Promise<string>), set: null as unknown },
    conn: {
      status: "open",
      onMessage: (kind: string, cb: (raw: unknown) => void) => {
        handlers.set(kind, [...(handlers.get(kind) ?? []), cb]);
        return () => handlers.set(kind, (handlers.get(kind) ?? []).filter((h) => h !== cb));
      },
      onStatus: () => () => {},
      request: async () => ({}),
    },
  };
});
vi.mock("@/lib/sidecarConnection", () => ({ getSharedConnection: () => Promise.resolve(conn) }));
const report = vi.fn();
const resync = vi.fn();
vi.mock("@/lib/recordingClient", () => {
  const api = { notifySlideChange: (a: unknown) => report(a), updateSetlistContent: (...a: unknown[]) => resync(...a) };
  return { useRecordingSession: () => api };
});
vi.mock("@/lib/tauri", () => ({
  markSetlistUsed: () => Promise.resolve(),
  getSetlist: () => Promise.resolve(library.set),
  addSetlistItem: () => library.add!(),
}));

import { usePresentationController } from "@/lib/presentation/hook";
import { buildContext, type PresentationContext } from "@/lib/presentation/state";
import { SERVICE_RULES_KEY, usePresentationSession } from "@/lib/presentation/usePresentationSession";
import { useHumanActions } from "@/lib/scripture/liveScripture";
import type { SetlistDetail } from "@/lib/tauri";
import { tokenize } from "@/lib/parseSong";

const words = (i: number) => `[Verse 1]\nline one ${i}\n\nline two ${i}\n\nline three ${i}\n\nline four ${i}`;
const detail = (n: number) =>
  ({
    id: "s1",
    name: "Sunday",
    items: Array.from({ length: n }, (_, i) => ({
      id: `it${i}`,
      kind: "song",
      order: i,
      song_id: `s${i}`,
      slides_override: null,
      song: { id: `s${i}`, title: `Song ${i}`, body_text: words(i), slide_order: null },
    })),
  }) as unknown as SetlistDetail;

function service(first: PresentationContext, display: "slide" | "continuous") {
  return renderHook(
    ({ ctx }: { ctx: PresentationContext }) => {
      const { state, actions } = usePresentationController(ctx);
      const session = usePresentationSession({
        setlistId: "s1",
        recordingEnabled: false,
        itemIdx: state.itemIdx,
        slideIdx: state.slideIdx,
        jumpTo: actions.jumpTo,
        itemCount: ctx.items.length,
        displayPref: display,
        initialAiMode: "active",
        slidesFor: (i) => ctx.items[i]?.slides.map((s) => ({ words: tokenize(s.lyrics) })),
      });
      return { state, person: useHumanActions(actions, session.personMoved), flow: session.flowAnchor };
    },
    { initialProps: { ctx: first } },
  );
}

const send = (kind: string, msg: object) => act(() => (handlers.get(kind) ?? []).forEach((h) => h({ kind, ...msg })));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe.each(["slide", "continuous"] as const)("on a %s display", (display) => {
  beforeEach(() => {
    vi.useFakeTimers();
    handlers.clear();
    report.mockClear();
    resync.mockClear();
    library.set = null;
    localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  /** The AI puts slide `slide` (from 1; 4 words each here) up. */
  const ai = (slide: number, after?: number) =>
    display === "slide"
      ? send("slide_change", { item_idx: 0, slide_idx: slide, confidence: 1, source: "ai", after_move: after })
      : send("flow_position", { item_idx: 0, word: (slide - 1) * 3, rate_wps: 0, limit: 99, confidence: 1, after_move: after });

  async function start() {
    const hook = service(buildContext(detail(3)), display);
    await wait(0);
    const at = () => [hook.result.current.state.itemIdx, hook.result.current.state.slideIdx];
    return { ...hook, at };
  }

  it("a move the AI made before the person's doesn't land on it", async () => {
    const { result, at } = await start();
    ai(2);
    expect(at()).toEqual([0, 2]);
    act(() => result.current.person.nextSlide());
    ai(2);
    await wait(600);
    expect(at()).toEqual([0, 3]);
    expect(report).toHaveBeenLastCalledWith({ itemIdx: 0, slideIdx: 3, source: "manual", move: 1 });
    ai(4, 1);
    await wait(300);
    expect(at()).toEqual([0, 4]);
    expect(report).toHaveBeenLastCalledWith({ itemIdx: 0, slideIdx: 4, source: "ai", move: 1 });
  });

  it("going back to a slide the AI had shown is still a person's move", async () => {
    const { result, at } = await start();
    ai(2);
    act(() => result.current.person.nextSlide());
    act(() => result.current.person.prevSlide());
    expect(at()).toEqual([0, 2]);
    expect(report).toHaveBeenLastCalledWith({ itemIdx: 0, slideIdx: 2, source: "manual", move: 2 });
  });

  it("choosing the slide that's up keeps it there", async () => {
    const { result, at } = await start();
    ai(2);
    report.mockClear();
    act(() => result.current.person.jumpTo(0, 2));
    expect(report).toHaveBeenCalledWith({ itemIdx: 0, slideIdx: 2, source: "manual", move: 1 });
    expect(result.current.flow).toEqual({ kind: "slide", itemIdx: 0, slideIdx: 2 });
    ai(3);
    await wait(600);
    expect(at()).toEqual([0, 2]);
  });

  it("the AI carries on after 5 seconds, even if the engine never heard", async () => {
    const { result, at } = await start();
    act(() => result.current.person.jumpTo(0, 1));
    await wait(5000);
    ai(2);
    await wait(300);
    expect(at()).toEqual([0, 2]);
  });

  it("a library song the AI was adding doesn't take the screen from someone who has moved", async () => {
    const { result, at, rerender } = await start();
    let added = (_id: string) => {};
    library.add = () => new Promise((r) => (added = r));
    library.set = detail(3);
    const song = { song_id: "s3", title: "Song 3", item_idx: 3, slide_idx: 1, source: "ai" };
    send("import_library_song", song);
    await wait(0);
    act(() => result.current.person.jumpTo(1, 1));
    library.set = detail(4);
    added("it3");
    await wait(0);
    rerender({ ctx: buildContext(detail(4)) });
    await wait(0);
    expect(at()).toEqual([1, 1]);
    expect(resync).toHaveBeenLastCalledWith(expect.anything(), 1); // the engine is told so too
    // and one from before their move isn't added at all: the engine gets the set as it is
    resync.mockClear();
    library.add = () => Promise.reject(new Error("not to be added"));
    send("import_library_song", { ...song, song_id: "s9" });
    await wait(0);
    expect(resync).toHaveBeenCalledTimes(1);
  });

  it("the AI moving on in a song it's still adding doesn't put up the last song instead", async () => {
    const { at, rerender } = await start();
    let added = (_id: string) => {};
    library.add = () => new Promise((r) => (added = r));
    library.set = detail(3);
    send("import_library_song", { song_id: "s3", title: "Song 3", item_idx: 3, slide_idx: 1, source: "ai" });
    await wait(0);
    send("slide_change", { item_idx: 3, slide_idx: 2, confidence: 1, source: "ai" });
    expect(at()).toEqual([0, 0]);
    library.set = detail(4);
    added("it3");
    await wait(0);
    rerender({ ctx: buildContext(detail(4)) });
    await wait(0);
    // where it has got to; scrolling, its track says that instead
    expect(at()).toEqual([3, display === "slide" ? 2 : 1]);
  });

  it("a second spoken request isn't refused for the first one's move", async () => {
    const { at } = await start();
    const voice = (slide_idx: number) => send("slide_change", { item_idx: 0, slide_idx, confidence: 1, source: "voice", after_move: null });
    voice(1);
    voice(3);
    expect(at()).toEqual([0, 3]);
  });

  it("a spoken request from before someone's tap doesn't land on it", async () => {
    const { result, at } = await start();
    act(() => result.current.person.jumpTo(0, 3));
    send("slide_change", { item_idx: 0, slide_idx: 1, confidence: 1, source: "voice", after_move: null });
    expect(at()).toEqual([0, 3]);
    send("slide_change", { item_idx: 0, slide_idx: 1, confidence: 1, source: "voice", after_move: 1 });
    expect(at()).toEqual([0, 1]);
    expect(report).toHaveBeenLastCalledWith({ itemIdx: 0, slideIdx: 1, source: "voice", move: 2 });
  });

  it("asking out loud for a slide the AI had put up holds it there", async () => {
    const { result, at } = await start();
    ai(2);
    send("slide_change", { item_idx: 0, slide_idx: 2, confidence: 1, source: "voice", after_move: null });
    expect(report).toHaveBeenLastCalledWith({ itemIdx: 0, slideIdx: 2, source: "voice", move: 1 });
    expect(result.current.flow).toEqual({ kind: "slide", itemIdx: 0, slideIdx: 2 });
    expect(at()).toEqual([0, 2]);
  });

  it("the old rules are one switch away", async () => {
    localStorage.setItem(SERVICE_RULES_KEY, "old");
    const { result, at } = await start();
    act(() => result.current.person.jumpTo(0, 3));
    // the engine isn't told of a move, so its own new rules stay out of it too
    expect(report).toHaveBeenLastCalledWith({ itemIdx: 0, slideIdx: 3, source: "manual", move: undefined });
    ai(2);
    await wait(300);
    expect(at()).toEqual([0, 2]);
  });
});

const traces = process.env.SERVICE_TRACES;
const recordings = join(homedir(), "Library/Application Support/com.churchslides.app/recordings");

describe.runIf(traces)("recorded services", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  type Heard = { t_audio: number; kind: string; source?: string };
  type Shown = [ms: number, itemIdx: number, slideIdx: number];
  const files = traces ? readdirSync(traces).filter((f) => f.endsWith(".jsonl")) : [];
  /** The engine hears of a click this long after it, and then holds its moves. */
  const HEARD_MS = 300;

  function load(file: string) {
    const rec = JSON.parse(readFileSync(join(recordings, file.split(".")[0]!, "recording.json"), "utf8")) as {
      setlist_content: { title: string; slides: string[][] }[];
    };
    const set = detail(rec.setlist_content.length);
    set.items.forEach((item, i) => {
      item.song!.title = rec.setlist_content[i]!.title;
      item.song!.body_text = `[Verse 1]\n${rec.setlist_content[i]!.slides.slice(1).map((w) => w.join(" ")).join("\n\n")}`;
    });
    const heard = readFileSync(join(traces!, file), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Heard)
      .filter((m) => (m.kind === "slide_change" && m.source === "ai") || m.kind === "flow_position");
    return { ctx: buildContext(set), heard };
  }

  async function play(file: string, display: "slide" | "continuous", rules: "old" | "new", clicks: number[] = []) {
    const { ctx, heard } = load(file);
    localStorage.setItem(SERVICE_RULES_KEY, rules);
    handlers.clear();
    const hook = service(ctx, display);
    await wait(0);
    const shown: Shown[] = [];
    let now = 0;
    const note = () => {
      const { itemIdx, slideIdx } = hook.result.current.state;
      const last = shown.at(-1);
      if (!last || last[1] !== itemIdx || last[2] !== slideIdx) shown.push([now, itemIdx, slideIdx]);
    };
    note();
    const until = async (t: number) => {
      while (now < t) {
        const ms = Math.min(100, t - now);
        await wait(ms);
        now += ms;
        note();
      }
    };
    const events = [
      ...heard.map((m) => ({ t: Math.round(m.t_audio * 1000), m })),
      ...clicks.map((t) => ({ t, m: null })),
    ].sort((a, b) => a.t - b.t);
    for (const { t, m } of events) {
      await until(t);
      if (m === null) act(() => hook.result.current.person.jumpTo(hook.result.current.state.itemIdx, 1));
      else {
        const after = clicks.filter((c) => c + HEARD_MS <= t);
        if (after.length > 0 && t < after.at(-1)! + HEARD_MS + 5000) continue; // the engine holds
        send(m.kind, { ...m, after_move: after.length || null });
      }
      note();
    }
    await until(now + 3000);
    hook.unmount();
    return shown;
  }

  const each = files.flatMap((f) => (["slide", "continuous"] as const).map((d) => [f, d] as const));
  const at = (shown: Shown[], t: number) => shown.filter((s) => s[0] <= t).at(-1)!.slice(1).join("/");

  it.each(each)("%s, %s: the same slides", async (file, display) => {
    const old = await play(file, display, "old");
    expect(old.length).toBeGreaterThan(3);
    expect(await play(file, display, "new")).toEqual(old);
    console.log(`${file} ${display}: ${old.length} slides, the same`);
  }, 60_000);

  it.each(each)("%s, %s: with someone clicking just before the AI moves", async (file, display) => {
    const changes = (await play(file, display, "old")).slice(1).map((s) => s[0]);
    const clicks: number[] = [];
    for (const t of changes) if (t > (clicks.at(-1) ?? 0) + 20_000) clicks.push(t - 150);
    const [old, now] = [await play(file, display, "old", clicks), await play(file, display, "new", clicks)];
    let undone = 0;
    for (const c of clicks) {
      for (let t = c; t < c + HEARD_MS + 4500; t += 100) expect(at(now, t).split("/")[1]).toBe("1");
      if (at(old, c + 1000).split("/")[1] !== "1") undone++;
    }
    const last = Math.max(old.at(-1)![0], now.at(-1)![0]);
    let differ = 0;
    for (let t = 0; t < last; t += 100) {
      const since = t - (clicks.filter((c) => c <= t).at(-1) ?? -1e9);
      if (at(old, t) === at(now, t) || since <= 15_000) continue;
      differ++;
      // the slide they chose, still up until the AI next moves on
      expect(at(now, t).split("/")[1]).toBe("1");
    }
    console.log(`${file} ${display}: ${clicks.length} clicks, ${undone} undone before and 0 now; ${differ / 10} s different later than 15 s after a click`);
  }, 60_000);
});
