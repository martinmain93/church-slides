import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLayoutEffect, useRef } from "react";

import { FakeMic, installFakeMic } from "@/__tests__/fakeMic";
import { LibraryProvider } from "@/library/context";
import { webLibrary, type WebLibrary } from "@/library/web";
import { memoryPersist } from "@/library/web/persist";
import { RecordStore } from "@/library/web/store";
import { ConfirmProvider } from "@/lib/confirm";
import { ToastProvider } from "@/lib/toast";
import { PcmStream } from "@/lib/practice/pcm";
import { slideInView, sungLine, useGlide, wordY, type Glide } from "@/lib/practice/useGlide";
import type { BandSong } from "@/lib/band/protocol";
import { useListen } from "@/lib/practice/useListen";
import { PracticeListener, type PracticeSong } from "@/lib/practice/listener";
import { WEB_CHART_PREFS } from "@/web/live";
import { SongPage } from "@/web/pages/SongPage";

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  static get last() {
    return FakeSocket.all[FakeSocket.all.length - 1]!;
  }
  readyState = 1;
  bufferedAmount = 0;
  sent: (string | ArrayBuffer)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(m: string | ArrayBuffer) {
    this.sent.push(m);
  }
  close() {
    this.readyState = 3;
  }
  say(m: object) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  json() {
    return this.sent.filter((m) => typeof m === "string").map((m) => JSON.parse(m as string) as Record<string, unknown>);
  }
  sounds() {
    return this.sent.filter((m) => typeof m !== "string").length;
  }
}

let mic: ReturnType<typeof installFakeMic>;
const realHash = window.location.hash;

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  mic = installFakeMic();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.location.hash = realHash;
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const button = () => screen.getByTestId("listen");
const track = (over = {}) => ({ type: "track", item: 0, word: 2, rate: 1, correction: 0, settle: 2, limit: 7, jump: false, confidence: 0.9, ...over });

// Public-domain words only (AGENTS.md).
const CHARTED = JSON.stringify({
  version: 1,
  key: "G",
  sections: [
    {
      label: "Verse 1",
      stanzas: [[{ text: "Amazing grace how sweet the sound", chords: ["G", "Em7", "Ema7", "(G/B)"].map((chord, i) => ({ pos: i * 8, chord })) }]],
    },
  ],
});
async function service(chart?: string) {
  const store = await RecordStore.open(memoryPersist());
  const lib: WebLibrary = webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined });
  const grace = await lib.createSong({ title: "Amazing Grace", body_text: "[Verse 1]\nAmazing grace how sweet the sound" });
  if (chart) await lib.saveChart(grace, { chart_json: chart, original_key: "G" });
  const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: "[Verse 1]\nHoly holy holy" });
  const id = await lib.createSetlist("Sunday");
  const first = await lib.addSong(id, grace);
  const second = await lib.addSong(id, holy);
  const address = vi.fn(async () => "wss://api.example.test/practice?ticket=1");
  const at = (item: string, song: string) => (
    <LibraryProvider source={lib}>
      <ToastProvider>
        <ConfirmProvider>
          <SongPage id={song} playKey={null} back="#/services" from={id} itemId={item} listenAddress={address} />
        </ConfirmProvider>
      </ToastProvider>
    </LibraryProvider>
  );
  const view = render(at(first, grace));
  await screen.findByTestId("song-words");
  return { address, second, open: () => view.rerender(at(second, holy)), back: () => view.rerender(at(first, grace)), leave: view.unmount };
}

async function listening(chart?: string) {
  const s = await service(chart);
  fireEvent.click(button());
  await act(async () => mic.open());
  await settle();
  await act(async () => FakeSocket.last.onopen?.());
  await act(async () => FakeSocket.last.say({ type: "listening" }));
  return s;
}

describe("Listen", () => {
  it("never leaves the microphone on when its sound can't be read", async () => {
    await service();
    const broken = vi.spyOn(FakeMic.prototype, "createScriptProcessor").mockImplementation(() => {
      throw new Error("no");
    });
    fireEvent.click(button());
    await act(async () => mic.open());
    await settle();
    expect(screen.getByText("Couldn't open the microphone.")).toBeInTheDocument();
    expect(FakeMic.last!.tracksStopped).toBe(true);
    broken.mockRestore();
  });

  it("opens the microphone as it is, sends the set, then the sound", async () => {
    await listening();
    expect(mic.getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const start = FakeSocket.last.json()[0] as { at: number[]; songs: { slides: string[][]; sections: string[] }[] };
    expect(start.at).toEqual([0, 0]);
    expect(start.songs[0]).toMatchObject({ slides: [["amazing", "grace", "how", "sweet", "the", "sound"]], sections: ["verse:1"] });
    expect(start.songs).toHaveLength(2);
    expect(button()).toHaveTextContent("Listening");
    FakeMic.last!.feed(0.1, 48_000);
    expect(FakeSocket.last.sounds()).toBeGreaterThanOrEqual(9);
  });

  it("sends nothing before the microphone is allowed, and says why it can't listen", async () => {
    const s = await service();
    fireEvent.click(button());
    await act(async () => mic.deny(new DOMException("no", "NotAllowedError")));
    await settle();
    expect(s.address).not.toHaveBeenCalled();
    expect(screen.getByText("Allow the microphone, then tap Listen again.")).toBeInTheDocument();
    expect(button()).toHaveTextContent("Listen");
  });

  it("stops on a second tap, and on leaving", async () => {
    const s = await listening();
    fireEvent.click(button());
    expect(FakeMic.last!.tracksStopped).toBe(true);
    expect(FakeSocket.last.json().at(-1)).toEqual({ type: "end" });
    expect(button()).toHaveAttribute("aria-pressed", "false");
    s.leave();
    cleanup();
    await listening().then((again) => again.leave());
    expect(FakeMic.last!.tracksStopped).toBe(true);
  });

  it("reconnects by itself, from where it was, with the microphone left open", async () => {
    const s = await listening();
    await act(async () => FakeSocket.last.say({ type: "at", item: 1, slide: 0 }));
    vi.useFakeTimers();
    await act(async () => FakeSocket.last.onclose?.({ code: 1006 }));
    expect(screen.getByText("Not listening. Reconnecting")).toBeInTheDocument();
    expect(FakeMic.last!.tracksStopped).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(s.address).toHaveBeenCalledTimes(2);
    await act(async () => FakeSocket.last.onopen?.());
    expect(FakeSocket.last.json()[0]).toMatchObject({ at: [1, 0] });
    await act(async () => FakeSocket.last.say({ type: "listening" }));
    expect(screen.queryByText("Not listening. Reconnecting")).toBeNull();
  });

  it("treats a connection the sound isn't getting through as dropped", async () => {
    await listening();
    FakeSocket.last.bufferedAmount = 200_000;
    await act(async () => FakeMic.last!.feed(0.1, 48_000));
    expect(screen.getByText("Not listening. Reconnecting")).toBeInTheDocument();
  });

  it("turns itself off when trying again won't help", async () => {
    await listening();
    await act(async () => FakeSocket.last.onclose?.({ code: 4429 }));
    expect(screen.getByText("Too many people are practising now. Try again soon.")).toBeInTheDocument();
    expect(FakeMic.last!.tracksStopped).toBe(true);
  });

  it("opens another song when it's sung", async () => {
    const s = await listening();
    await act(async () => FakeSocket.last.say(track({ item: 1, word: 1 })));
    await vi.waitFor(() => expect(window.location.hash).toContain(s.second));
    s.open();
    await settle();
    // it knows already: not told it was opened by hand
    expect(FakeSocket.last.json().some((m) => m.type === "here")).toBe(false);
  });

  it("offers the key being played, once, and only when it isn't the one shown", async () => {
    await listening(CHARTED);
    const start = FakeSocket.last.json()[0] as { songs: { chords?: number[] }[] };
    expect(start.songs[0]!.chords?.flatMap((n, i) => (n ? [[i, n]] : []))).toEqual([[8, 1], [9, 1], [14, 2]]); // E, Em, G twice
    expect(start.songs[1]!.chords).toBeUndefined();
    const heard = (shift: number, item = 0) => act(async () => FakeSocket.last.say({ type: "key", item, shift }));
    await heard(0);
    expect(screen.queryByTestId("key-chip")).toBeNull(); // as written
    await heard(5, 1);
    expect(screen.queryByTestId("key-chip")).toBeNull(); // not this song
    await heard(5);
    expect(screen.getByTestId("key-chip")).toHaveTextContent("Sounds like you’re in C");
    fireEvent.click(screen.getByText("Change key"));
    expect(screen.getByTestId("band-key")).toHaveTextContent("C");
    expect(screen.queryByTestId("key-chip")).toBeNull();
    await heard(10);
    fireEvent.click(screen.getByRole("button", { name: "Keep this key" }));
    expect(screen.getByTestId("band-key")).toHaveTextContent("C");
    await heard(5);
    await heard(10);
    expect(screen.queryByTestId("key-chip")).toBeNull(); // asked already
  });

  it("doesn't ask again about a key turned down, after another song or a new start", async () => {
    const s = await listening(CHARTED);
    const heard = () => act(async () => FakeSocket.last.say({ type: "key", item: 0, shift: 5 }));
    await heard();
    fireEvent.click(screen.getByRole("button", { name: "Keep this key" }));
    expect(document.activeElement).toBe(screen.getByTestId("key-button"));
    s.open();
    await settle();
    s.back();
    await settle();
    expect(screen.queryByTestId("key-chip")).toBeNull();
    await heard();
    expect(screen.queryByTestId("key-chip")).toBeNull();
    // one not answered yet is still there after a look at the next song
    await act(async () => FakeSocket.last.say({ type: "key", item: 0, shift: 10 }));
    expect(screen.getByTestId("key-chip")).toHaveTextContent("in F");
    s.open();
    await settle();
    expect(screen.queryByTestId("key-chip")).toBeNull();
    s.back();
    await settle();
    expect(screen.getByTestId("key-chip")).toHaveTextContent("in F");
    fireEvent.keyDown(screen.getByText("Change key"), { key: "Escape" });
    expect(screen.queryByTestId("key-chip")).toBeNull();
  });

  it("doesn't take a lifted last chorus for another key, even from a new engine", async () => {
    await listening(CHARTED);
    await act(async () => FakeSocket.last.say({ type: "key", item: 0, shift: 0 }));
    await act(async () => FakeSocket.last.say({ type: "key", item: 0, shift: 2 }));
    expect(screen.queryByTestId("key-chip")).toBeNull();
    await act(async () => FakeSocket.last.say({ type: "key", item: 0, shift: 10 }));
    expect(screen.getByTestId("key-chip")).toHaveTextContent("in F");
    // up again, but to the key on the page
    await act(async () => FakeSocket.last.say({ type: "key", item: 0, shift: 0 }));
    expect(screen.queryByTestId("key-chip")).toBeNull();
  });

  it("keeps the key chip until it's answered, and leaves someone reading capo shapes alone", async () => {
    localStorage.setItem(WEB_CHART_PREFS, JSON.stringify({ capo: 2 }));
    await listening(CHARTED);
    const heard = (shift: number) => act(async () => FakeSocket.last.say({ type: "key", item: 0, shift }));
    await heard(10); // the F shapes on the page, with no capo on
    expect(screen.queryByTestId("key-chip")).toBeNull();
    vi.useFakeTimers();
    await heard(3);
    expect(screen.getByTestId("key-chip")).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect(screen.getByTestId("key-chip")).toBeInTheDocument();
    await heard(0); // back to the key on the page
    expect(screen.queryByTestId("key-chip")).toBeNull();
  });

  it("doesn't offer the key just left when another is picked by hand", async () => {
    await listening(CHARTED);
    await act(async () => FakeSocket.last.say({ type: "key", item: 0, shift: 0 }));
    fireEvent.click(screen.getByTestId("key-button"));
    fireEvent.click(within(screen.getByTestId("key-menu")).getByRole("button", { name: /^A\b/ }));
    expect(screen.getByTestId("band-key")).toHaveTextContent("A");
    expect(screen.queryByTestId("key-chip")).toBeNull();
    await act(async () => FakeSocket.last.say({ type: "key", item: 0, shift: 0 })); // a new engine says it again
    expect(screen.queryByTestId("key-chip")).toBeNull();
  });

  it("is told of a song opened by hand, and doesn't jump back to the last one", async () => {
    const s = await listening();
    s.open();
    await settle();
    expect(FakeSocket.last.json().at(-1)).toEqual({ type: "here", item: 1, slide: 0 });
    window.location.hash = "#/stay";
    await act(async () => FakeSocket.last.say(track({ item: 0 })));
    await settle();
    expect(window.location.hash).toBe("#/stay");
  });

  it("is told of a song opened while it was starting", async () => {
    const s = await service();
    fireEvent.click(button());
    await act(async () => mic.open());
    await settle();
    await act(async () => FakeSocket.last.onopen?.());
    s.open();
    await settle();
    expect(FakeSocket.last.json()).toHaveLength(1); // the start, with the first song
    await act(async () => FakeSocket.last.say({ type: "listening" }));
    expect(FakeSocket.last.json().at(-1)).toEqual({ type: "here", item: 1, slide: 0 });
  });

  it("doesn't open another song while someone keeps scrolling", async () => {
    await listening();
    await act(async () => FakeSocket.last.say(track()));
    vi.useFakeTimers();
    window.location.hash = "#/stay";
    const main = screen.getByTestId("song-words").closest("main")!;
    for (let i = 0; i < 4; i++) {
      fireEvent.wheel(main);
      await act(async () => vi.advanceTimersByTimeAsync(2_000));
    }
    await act(async () => FakeSocket.last.say(track({ item: 1, word: 1 })));
    expect(window.location.hash).toBe("#/stay");
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    await act(async () => FakeSocket.last.say(track({ item: 1, word: 1 })));
    expect(window.location.hash).not.toBe("#/stay");
  });

  it("begins again where it was when another song's words change", async () => {
    const song = (w: string): PracticeSong => ({ title: w, slides: [[w], [w]], sections: ["verse:1", "verse:1"] });
    vi.useFakeTimers();
    const l = new PracticeListener({ address: async () => "wss://x", songs: [song("a"), song("b")], at: [0, 0], onState: vi.fn(), onTrack: vi.fn(), random: () => 0.5 });
    void l.start();
    await vi.advanceTimersByTimeAsync(0);
    mic.open();
    await vi.advanceTimersByTimeAsync(0);
    FakeSocket.last.onopen?.();
    FakeSocket.last.say({ type: "listening" });
    FakeSocket.last.say({ type: "at", item: 0, slide: 1 });
    l.replace([song("a"), song("c")], 0);
    await vi.advanceTimersByTimeAsync(600);
    FakeSocket.last.onopen?.();
    expect(FakeSocket.last.json()[0]).toMatchObject({ at: [0, 1] });
    l.replace([song("d"), song("c")], 0);
    await vi.advanceTimersByTimeAsync(2_000);
    FakeSocket.last.onopen?.();
    expect(FakeSocket.last.json()[0]).toMatchObject({ at: [0, 0] });
    l.stop();
  });

  it("lets go when scrolled by hand, and Follow comes back", async () => {
    await listening();
    await act(async () => FakeSocket.last.say(track()));
    fireEvent.wheel(screen.getByTestId("song-words").closest("main")!);
    expect(button()).toHaveTextContent("Follow");
    fireEvent.click(button());
    expect(button()).toHaveTextContent("Listening");
    expect(FakeMic.last!.tracksStopped).toBe(false);
  });

  it("goes on through a tap on Follow just as the next song opens", async () => {
    const song = (itemId: string) => ({ itemId, title: itemId, transpose: 0, slides: [{ lyrics: "Amazing grace", section: { type: "verse", number: 1 } }] });
    const songs = [song("a"), song("b")] as unknown as BandSong[];
    const { result, rerender, unmount } = renderHook(({ songIdx }) => useListen({ songs, songIdx, onSong: () => undefined, address: async () => "wss://api.example.test/practice?ticket=1" }), {
      initialProps: { songIdx: 0 },
    });
    act(() => result.current.tap());
    await act(async () => mic.open());
    await settle();
    await act(async () => FakeSocket.last.onopen?.());
    await act(async () => FakeSocket.last.say({ type: "listening" }));
    const clock = vi.spyOn(Date, "now");
    const t = 1_000_000;
    clock.mockReturnValue(t);
    act(() => result.current.onHand());
    expect(result.current.following).toBe(false);
    clock.mockReturnValue(t + 6_000);
    await act(async () => FakeSocket.last.say(track({ item: 1 })));
    rerender({ songIdx: 1 });
    expect(result.current.following).toBe(true);
    clock.mockReturnValue(t + 6_200);
    act(() => result.current.tap());
    expect(result.current.state).not.toBe("off");
    clock.mockReturnValue(t + 8_000);
    act(() => result.current.tap());
    expect(result.current.state).toBe("off");
    clock.mockRestore();
    unmount();
  });

  it("goes on through a chord edit, and through a tap on Follow just as it goes", async () => {
    const song = (chord: string) =>
      [
        {
          itemId: "a",
          title: "Amazing Grace",
          transpose: 0,
          slides: [{ lyrics: "Amazing grace", section: { type: "verse", number: 1 } }],
          chart: { version: 1, key: "G", sections: [{ label: "Verse 1", stanzas: [[{ text: "Amazing grace", chords: [{ pos: 0, chord }] }]] }] },
        },
      ] as unknown as BandSong[];
    const address = async () => "wss://api.example.test/practice?ticket=1";
    const { result, rerender, unmount } = renderHook(({ songs }) => useListen({ songs, songIdx: 0, onSong: () => undefined, address }), {
      initialProps: { songs: song("G") },
    });
    act(() => result.current.tap());
    await act(async () => mic.open());
    await settle();
    const socket = FakeSocket.last;
    await act(async () => socket.onopen?.());
    await act(async () => socket.say({ type: "listening" }));
    await act(async () => socket.say({ type: "key", item: 0, shift: 5 }));
    expect(result.current.playedShift).toBe(5);
    rerender({ songs: song("D") });
    await settle();
    expect(FakeSocket.last).toBe(socket);
    expect(result.current.state).toBe("listening");
    expect(result.current.playedShift).toBeNull(); // heard against the chart as it was

    act(() => result.current.onHand());
    expect(result.current.following).toBe(false);
    act(() => result.current.onReached());
    act(() => result.current.tap());
    expect(result.current.state).toBe("listening");
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1500);
    act(() => result.current.tap());
    expect(result.current.state).toBe("off");
    later.mockRestore();
    unmount();
  });
});

describe("the sound sent up", () => {
  function through(hz: number, rate = 48_000) {
    const got: number[] = [];
    const s = new PcmStream(rate, (b) => got.push(...new Int16Array(b)));
    const wave = Float32Array.from({ length: rate }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
    for (let i = 0; i < wave.length; i += 4096) s.push(wave.subarray(i, i + 4096));
    const rms = Math.sqrt(got.reduce((a, v) => a + (v / 0x7fff) ** 2, 0) / got.length);
    return { got, rms };
  }
  it.each([48_000, 44_100, 16_000])("is a second for a second, at 16 kHz from %i", (rate) => {
    const { got, rms } = through(440, rate);
    expect(got.length).toBeGreaterThanOrEqual(14_400);
    expect(got.length).toBeLessThanOrEqual(16_000);
    expect(rms).toBeCloseTo(0.354, 1);
  });
  it("leaves out what's too high for it, rather than folding it over the voice", () => {
    expect(through(11_000).rms).toBeLessThan(0.02);
  });
});

it("marks the part being sung while words are heard, and keeps its place when they stop", async () => {
  await listening();
  const marked = () => document.querySelector("[data-singing]")?.textContent ?? null;
  act(() => FakeSocket.last.say(track()));
  expect(marked()).toBeNull();
  act(() => FakeSocket.last.say({ type: "words", on: true }));
  await waitFor(() => expect(marked()).toContain("Amazing grace"));
  act(() => FakeSocket.last.say({ type: "words", on: false }));
  await waitFor(() => expect(marked()).toBeNull());
  // The place stood: it's marked again without another track.
  act(() => FakeSocket.last.say({ type: "words", on: true }));
  await waitFor(() => expect(marked()).toContain("Amazing grace"));
  fireEvent.click(button());
  expect(marked()).toBeNull();
});

it("keeps the room under the song when listening stops, so the page stays where it is", async () => {
  await listening();
  const room = () => document.querySelector("main > [aria-hidden]:last-child");
  expect(room()).not.toBeNull();
  fireEvent.click(button());
  expect(room()).not.toBeNull();
});

it("marks the part the page scrolls to, in the same frame", () => {
  vi.useFakeTimers();
  const at = (word: number, limit: number): Glide => ({
    track: { itemIdx: 0, word, rateWps: 0, correction: 0, settleSeconds: 2, limit, jump: true, receivedAtMs: Date.now() },
    words: true,
    following: true,
    onHand: vi.fn(),
    onReached: vi.fn(),
  });
  // Two lines, a screen and a half apart.
  const box = (top: number, height: number) => () => ({ top, height, bottom: top + height }) as DOMRect;
  function Chart({ glide }: { glide: Glide }) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      const el = ref.current!;
      Object.defineProperties(el, { clientHeight: { value: 400 }, scrollHeight: { value: 2000 } });
      el.getBoundingClientRect = box(0, 400);
      el.querySelectorAll("p").forEach((p, i) => (p.getBoundingClientRect = box(600 * i - el.scrollTop, 20)));
    });
    useGlide(ref, glide);
    return (
      <div ref={ref} data-testid="scroller">
        <div data-part="1"><p data-from="0" data-to="6" /></div>
        <div data-part="2"><p data-from="6" data-to="12" /></div>
      </div>
    );
  }
  const marked = () => document.querySelector("[data-singing]")?.getAttribute("data-part");
  const view = render(<Chart glide={at(5, 6)} />);
  act(() => void vi.advanceTimersByTime(50));
  expect(marked()).toBe("1");
  const page = screen.getByTestId("scroller");
  expect(page.scrollTop).toBe(0);
  view.rerender(<Chart glide={at(6, 12)} />);
  act(() => void vi.advanceTimersByTime(50));
  expect(page.scrollTop).toBeCloseTo(480, 0);
  expect(marked()).toBe("2");
  // A little behind the page: it waits, rather than slide back by a line.
  page.scrollTop = 500;
  view.rerender(<Chart glide={at(6, 12)} />);
  act(() => void vi.advanceTimersByTime(2000));
  expect(page.scrollTop).toBe(500);
  page.scrollTop = 480;
  // Nobody heard: it stands still, wherever the track goes, until they are.
  view.rerender(<Chart glide={{ ...at(6, 12), words: false }} />);
  act(() => void vi.advanceTimersByTime(50));
  view.rerender(<Chart glide={{ ...at(1, 6), words: false }} />);
  act(() => void vi.advanceTimersByTime(3000));
  expect(page.scrollTop).toBeCloseTo(480, 0);
  expect(marked()).toBeUndefined();
  view.rerender(<Chart glide={at(1, 6)} />);
  act(() => void vi.advanceTimersByTime(50));
  expect(page.scrollTop).toBe(0);
  expect(marked()).toBe("1");
});

it("begins from the part being read, or before the song while its start is in sight", () => {
  const main = document.createElement("main");
  const box = (top: number, height: number) => () => ({ top, height, bottom: top + height }) as DOMRect;
  main.getBoundingClientRect = box(100, 600);
  const scrolled = (by: number) => {
    // An instrumental (slide 1) has no words, so no part.
    main.replaceChildren(
      ...[0, 2, 3].map((slide, i) => {
        const part = document.createElement("div");
        part.dataset.slide = String(slide);
        part.getBoundingClientRect = box(100 + 300 * i - by, 280);
        return part;
      }),
    );
    return slideInView(main);
  };
  expect(scrolled(0)).toBe(0);
  expect(scrolled(200)).toBe(0); // the first is still partly there
  expect(scrolled(290)).toBe(2);
  expect(scrolled(500)).toBe(3);
  expect(slideInView(document.createElement("div"))).toBe(0);
});

it("stays on the verse sung while waiting for the next one", () => {
  const lines = [{ from: 0, to: 6 }, { from: 6, to: 12 }, { from: 12, to: 18 }];
  expect(sungLine(lines, 5, 12)).toBe(lines[0]);
  expect(sungLine(lines, 12, 12)).toBe(lines[1]); // at the end of its slide
  expect(sungLine(lines, 12, 18)).toBe(lines[2]); // the next has begun
  expect(sungLine(lines, 18, 18)).toBe(lines[2]);
});

it("finds how far down the chart a word is", () => {
  const lines = [
    { from: 0, to: 4, top: 10, height: 20 },
    { from: 4, to: 8, top: 60, height: 20 },
  ];
  expect(wordY(lines, 0)).toBe(10);
  expect(wordY(lines, 2)).toBe(20);
  expect(wordY(lines, 4)).toBe(60);
  expect(wordY(lines, 9)).toBe(80);
});

it("follows again when the singing jumps to what the reader scrolled to", () => {
  // jsdom lays nothing out: two lines, 1000 apart, in a 400 high window
  let frame: FrameRequestCallback = () => undefined;
  let now = 0;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => ((frame = f), 1));
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const el = document.createElement("div");
  Object.defineProperties(el, { scrollHeight: { value: 2000 }, clientHeight: { value: 400 } });
  el.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  for (const [from, top] of [[0, 0], [10, 1000]] as const) {
    const line = document.createElement("p");
    line.dataset.from = String(from);
    line.dataset.to = String(from + 10);
    line.getBoundingClientRect = () => ({ top: top - el.scrollTop, height: 20 }) as DOMRect;
    el.append(line);
  }
  const at = (word: number): Glide["track"] => ({ itemIdx: 0, word, rateWps: 0, correction: 0, settleSeconds: 0, limit: 20, jump: true, receivedAtMs: Date.now() });
  const onReached = vi.fn();
  const Chart = ({ track }: { track: Glide["track"] }) => {
    useGlide({ current: el }, { track, following: false, onHand: vi.fn(), onReached });
    return null;
  };
  const { rerender } = render(<Chart track={at(1)} />);
  fireEvent.wheel(el);
  el.scrollTop = 800; // ahead, to the second line
  for (now = 100; now < 3000; now += 100) frame(now);
  expect(onReached).not.toHaveBeenCalled();
  rerender(<Chart track={at(11)} />);
  frame((now += 100));
  expect(onReached).toHaveBeenCalled();
  vi.restoreAllMocks();
});
