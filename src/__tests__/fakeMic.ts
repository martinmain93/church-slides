import { vi } from "vitest";
/**
 * A stand-in microphone: the test hands it frames of sound, as the browser
 * would once the microphone is open. `open` decides when getUserMedia answers.
 */
export class FakeMic {
  static last: FakeMic | null = null;
  sampleRate = 48_000;
  destination = {};
  closed = false;
  processor: { onaudioprocess: ((e: unknown) => void) | null; connect: () => void; disconnect: () => void } | null = null;
  tracksStopped = false;
  constructor() {
    FakeMic.last = this;
  }
  resume = async () => {};
  close = async () => {
    this.closed = true;
  };
  createMediaStreamSource() {
    return { connect: () => {} };
  }
  createScriptProcessor() {
    this.processor = { onaudioprocess: null, connect: () => {}, disconnect: () => {} };
    return this.processor;
  }
  /** One frame of sound, every sample `value` (2048 samples, as asked for). */
  feed(value: number, length = 2048) {
    const data = new Float32Array(length).fill(value);
    this.processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } });
  }
}

/** Installs the fake microphone; returns a way to open it (getUserMedia answering). */
export function installFakeMic() {
  let open: () => void = () => {};
  let deny: (e: unknown) => void = () => {};
  const stream = { getTracks: () => [{ stop: () => FakeMic.last && (FakeMic.last.tracksStopped = true) }] };
  const getUserMedia = vi.fn(
    () =>
      new Promise((resolve, reject) => {
        open = () => resolve(stream);
        deny = reject;
      }),
  );
  vi.stubGlobal("AudioContext", FakeMic);
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  return {
    getUserMedia,
    open: async () => {
      open();
      await Promise.resolve();
      await Promise.resolve();
    },
    deny: async (e: unknown) => {
      deny(e);
      await Promise.resolve();
    },
  };
}

/** The samples in a 16-bit WAV, as -1..1. */
export async function wavSamples(blob: Blob): Promise<{ rate: number; samples: number[] }> {
  // jsdom's Blob has no arrayBuffer(); a FileReader reads it.
  const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  const view = new DataView(buf);
  const samples = Array.from(new Int16Array(buf.slice(44)), (v) => v / 0x7fff);
  return { rate: view.getUint32(24, true), samples };
}

