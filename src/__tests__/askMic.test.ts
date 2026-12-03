import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A stand-in for the browser's speech recognition: the test says what it hears. */
class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = true;
  interimResults = false;
  maxAlternatives = 0;
  onresult: ((e: { results: unknown }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.onend?.();
  }
  abort() {
    this.onend?.();
  }
  /** The words so far, as one result (final or not). */
  hear(words: string, isFinal = false) {
    this.onresult?.({ results: [Object.assign([{ transcript: words }], { isFinal })] });
  }
}

async function freshMic() {
  vi.resetModules();
  return import("@/assistant/mic");
}

describe("Ask's microphone in a browser with its own speech recognition", () => {
  beforeEach(() => {
    FakeRecognition.last = null;
    (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition = FakeRecognition;
  });
  afterEach(() => {
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("shows the words as they're said, and ends with them", async () => {
    const mic = await freshMic();
    const seen: string[] = [];
    const l = await mic.startListening((w) => seen.push(w));
    const rec = FakeRecognition.last!;
    expect(rec.started).toBe(true);
    expect(rec.interimResults).toBe(true);
    expect(rec.continuous).toBe(false);
    rec.hear("make next");
    rec.hear("make next Sunday's service", true);
    rec.onend?.();
    expect(await l.done).toEqual({ text: "make next Sunday's service" });
    expect(seen).toEqual(["make next", "make next Sunday's service"]);
  });

  it("hears nothing when nothing was said", async () => {
    const mic = await freshMic();
    const l = await mic.startListening();
    FakeRecognition.last!.onerror?.({ error: "no-speech" });
    FakeRecognition.last!.onend?.();
    expect(await l.done).toBeNull();
  });

  it("says when the microphone isn't allowed", async () => {
    const mic = await freshMic();
    const l = await mic.startListening();
    FakeRecognition.last!.onerror?.({ error: "not-allowed" });
    FakeRecognition.last!.onend?.();
    await expect(l.done).rejects.toMatchObject({ name: "NotAllowedError" });
  });

  it("records for the gateway from then on, once the browser's own can't work", async () => {
    const mic = await freshMic();
    const l = await mic.startListening();
    FakeRecognition.last!.onerror?.({ error: "network" });
    FakeRecognition.last!.onend?.();
    await expect(l.done).rejects.toThrow(/try again/);
    FakeRecognition.last = null;
    // the next request records instead (no recorder here, so it says so)
    await expect(mic.startListening()).rejects.toThrow(/can't record/);
    expect(FakeRecognition.last).toBeNull();
  });

  it("isn't used in the desktop app", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const mic = await freshMic();
    await expect(mic.startListening()).rejects.toThrow(/can't record/);
    expect(FakeRecognition.last?.started ?? false).toBe(false);
  });
});
