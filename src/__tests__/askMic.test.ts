import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startRecording, toWav } from "@/assistant/mic";
import { FakeMic, installFakeMic, wavSamples } from "./fakeMic";

describe("Ask's microphone", () => {
  let mic: ReturnType<typeof installFakeMic>;
  beforeEach(() => {
    FakeMic.last = null;
    mic = installFakeMic();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks for the microphone in the tap itself", () => {
    startRecording();
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("says it's capturing only once sound is coming in, not while the microphone wakes up", async () => {
    const onCapturing = vi.fn();
    startRecording({ onCapturing });
    expect(onCapturing).not.toHaveBeenCalled();
    await mic.open();
    expect(onCapturing).not.toHaveBeenCalled();
    FakeMic.last!.feed(0); // still waking: pure zeros
    FakeMic.last!.feed(0);
    expect(onCapturing).not.toHaveBeenCalled();
    FakeMic.last!.feed(0.001); // the room's hum: it's on
    expect(onCapturing).toHaveBeenCalledTimes(1);
    FakeMic.last!.feed(0.3);
    expect(onCapturing).toHaveBeenCalledTimes(1);
  });

  it("keeps everything from the first sound, ends at a pause, and gives a 16 kHz WAV", async () => {
    const r = startRecording();
    await mic.open();
    FakeMic.last!.feed(0);
    // Said straight away: loud from the very first frame.
    FakeMic.last!.feed(0.5);
    for (let i = 0; i < 5; i++) FakeMic.last!.feed(0.25);
    // A pause long enough to end it (1.8 s of 2048-sample frames at 48 kHz).
    for (let i = 0; i < 45; i++) FakeMic.last!.feed(0.001);
    const blob = await r.done;
    expect(blob?.type).toBe("audio/wav");
    const { rate, samples } = await wavSamples(blob!);
    expect(rate).toBe(16_000);
    // The first frame said is the first thing in the clip: nothing lost.
    expect(samples[0]).toBeCloseTo(0.5, 3);
    expect(samples.slice(0, 682).every((v) => Math.abs(v - 0.5) < 0.001)).toBe(true);
    // Every frame from the first sound to the end of the pause (43 frames
    // make 1.8 s), at a third of the rate; the waking zeros aren't sound.
    expect(samples).toHaveLength(Math.floor(((1 + 5 + 43) * 2048) / 3));
    expect(FakeMic.last!.tracksStopped).toBe(true);
    expect(FakeMic.last!.closed).toBe(true);
  });

  it("keeps what was said while it was stopping on a tap", async () => {
    const r = startRecording();
    await mic.open();
    FakeMic.last!.feed(0.4);
    FakeMic.last!.feed(0.4);
    r.stop();
    FakeMic.last!.feed(0.9); // after the stop: not kept
    const { samples } = await wavSamples((await r.done)!);
    expect(samples).toHaveLength(Math.floor((2 * 2048) / 3));
    expect(samples.every((v) => Math.abs(v - 0.4) < 0.001)).toBe(true);
  });

  it("hears nothing when nothing was said", async () => {
    const r = startRecording();
    await mic.open();
    FakeMic.last!.feed(0.001);
    r.stop();
    expect(await r.done).toBeNull();
  });

  it("cancelled while starting: the microphone is let go as soon as it opens", async () => {
    const onCapturing = vi.fn();
    const r = startRecording({ onCapturing });
    r.stop();
    expect(await r.done).toBeNull();
    await mic.open();
    expect(FakeMic.last!.tracksStopped).toBe(true);
    expect(FakeMic.last!.processor).toBeNull();
    expect(onCapturing).not.toHaveBeenCalled();
  });

  it("says when the microphone isn't allowed", async () => {
    const r = startRecording();
    await mic.deny(new DOMException("Microphone not allowed", "NotAllowedError"));
    await expect(r.done).rejects.toMatchObject({ name: "NotAllowedError" });
  });

  it("shows the level while it records", async () => {
    const r = startRecording();
    await mic.open();
    FakeMic.last!.feed(0.001);
    const quiet = r.level();
    FakeMic.last!.feed(0.3);
    expect(r.level()).toBeGreaterThan(quiet);
    expect(r.level()).toBeLessThanOrEqual(1);
  });
});

describe("a WAV for the gateway", () => {
  it("takes 44.1 kHz down to 16 kHz", async () => {
    const { rate, samples } = await wavSamples(toWav([new Float32Array(44_100).fill(0.2)], 44_100));
    expect(rate).toBe(16_000);
    expect(samples).toHaveLength(16_000);
  });
});

it("the web app's headers let its own page open the microphone", () => {
  const headers = readFileSync("web/public/_headers", "utf8");
  expect(headers).toContain("microphone=(self)");
});
