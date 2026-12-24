import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installFakeMic } from "@/__tests__/fakeMic";
import { PracticeListener } from "@/lib/practice/listener";

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket;
  readyState = 1;
  bufferedAmount = 0;
  sent: (string | ArrayBuffer)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason?: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.last = this;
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
  texts() {
    return this.sent.filter((m) => typeof m === "string");
  }
  /** Every event sent up. */
  events() {
    const logs = this.texts().filter((t) => t.startsWith('{"type":"log",'));
    return logs.flatMap((t) => (JSON.parse(t) as { events: Record<string, unknown>[] }).events);
  }
}

const onRecorded = vi.fn();
let mic: ReturnType<typeof installFakeMic>;
let listener: PracticeListener;

beforeEach(async () => {
  vi.useFakeTimers({ now: 1_000 });
  vi.stubGlobal("WebSocket", FakeSocket);
  mic = installFakeMic();
  onRecorded.mockClear();
  listener = new PracticeListener({
    address: async () => "wss://api.example.test/practice?ticket=1",
    songs: [{ title: "Amazing Grace", slides: [["amazing", "grace"]], sections: ["verse:1"] }],
    at: [0, 0],
    onState: () => undefined,
    onTrack: () => undefined,
    onRecorded,
  });
  const started = listener.start();
  mic.open();
  await started;
  FakeSocket.last.onopen?.();
});
afterEach(() => {
  listener.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a practice that isn't recorded", () => {
  beforeEach(() => FakeSocket.last.say({ type: "listening" }));

  it("says it could show it, which the server needs to record", () => {
    expect(JSON.parse(FakeSocket.last.texts()[0]!)).toMatchObject({ type: "start", shows_recorded: true });
  });

  it("sends nothing about what the app did", () => {
    listener.log({ type: "hand" });
    FakeSocket.last.say({ type: "track", item: 0, word: 1, rate: 1 });
    vi.advanceTimersByTime(5_000);
    listener.stop();
    expect(FakeSocket.last.texts().map((t) => (JSON.parse(t) as { type: string }).type)).toEqual(["start", "end"]);
    expect(onRecorded).not.toHaveBeenCalled();
  });
});

describe("a practice that's recorded", () => {
  beforeEach(() => {
    FakeSocket.last.say({ type: "recorded" }); // first, as the server does
    FakeSocket.last.say({ type: "listening" });
  });

  it("says so, and what it's running on first", () => {
    expect(onRecorded).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.last.events()).toEqual([
      expect.objectContaining({ type: "client", version: expect.any(String), userAgent: navigator.userAgent, screen: expect.any(Array), at: 1_000 }),
    ]);
  });

  it("sends events together about once a second, each with its own time", () => {
    vi.advanceTimersByTime(1_000);
    const before = FakeSocket.last.texts().length;
    listener.log({ type: "hand" });
    vi.advanceTimersByTime(400);
    FakeSocket.last.say({ type: "track", item: 0, word: 1.5, rate: 1 });
    vi.advanceTimersByTime(500);
    expect(FakeSocket.last.texts()).toHaveLength(before);
    vi.advanceTimersByTime(100);
    expect(FakeSocket.last.texts()).toHaveLength(before + 1);
    expect(FakeSocket.last.events().slice(1)).toEqual([
      { type: "hand", at: 2_000 },
      { type: "track", item: 0, word: 1.5, at: 2_400 },
    ]);
  });

  it("sends the last ones before the end", () => {
    listener.log({ type: "tap" });
    listener.stop();
    const texts = FakeSocket.last.texts();
    expect(FakeSocket.last.events().at(-1)).toMatchObject({ type: "tap" });
    expect(texts.at(-1)).toBe('{"type":"end"}');
  });

  it("never sends more at once than the server takes", () => {
    for (let i = 0; i < 100; i++) listener.log({ type: "scroll", y: "x".repeat(500) });
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.last.events()).toHaveLength(101);
    expect(Math.max(...FakeSocket.last.texts().map((t) => t.length))).toBeLessThanOrEqual(20_000);
  });

  it.each([
    ["stalled", { bufferedAmount: 1_000_000 }],
    ["closing", { readyState: 2 }],
  ])("lets them go when the connection is %s", (_, how) => {
    vi.advanceTimersByTime(1_000);
    Object.assign(FakeSocket.last, how);
    listener.log({ type: "hand" });
    vi.advanceTimersByTime(1_000);
    Object.assign(FakeSocket.last, { bufferedAmount: 0, readyState: 1 });
    vi.advanceTimersByTime(5_000);
    expect(FakeSocket.last.events()).toHaveLength(1);
  });

  it("asks the server again on each connection", async () => {
    const first = FakeSocket.last;
    first.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeSocket.last).not.toBe(first);
    FakeSocket.last.onopen?.();
    FakeSocket.last.say({ type: "listening" });
    listener.log({ type: "hand" });
    vi.advanceTimersByTime(2_000);
    expect(FakeSocket.last.events()).toEqual([]);
  });
});
