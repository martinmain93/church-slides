/**
 * A microphone's sound as the speech server takes it: 16 kHz mono 16-bit, in
 * a steady stream. The clip recorder for Ask (`assistant/mic.ts`) averages
 * samples to get down to 16 kHz, enough for speech; music has sound above
 * 8 kHz that would fold back over the voice, so this filters it out first.
 */

export const PCM_RATE = 16_000;
/** A tenth of a second a message, as the desktop sends. */
const MESSAGE_SAMPLES = 1_600;
/** Half the filter's length, in output samples. */
const HALF = 12;

/** Turns a stream of input samples into 16-bit messages at 16 kHz. */
export class PcmStream {
  private readonly step: number;
  private readonly taps: number;
  /** Input not yet used, `start` samples into the stream. */
  private held = new Float32Array(0);
  /** Where in `held` the next output sample falls. */
  private at: number;
  private out = new Int16Array(MESSAGE_SAMPLES);
  private filled = 0;

  constructor(
    rate: number,
    private readonly send: (pcm: ArrayBuffer) => void,
  ) {
    this.step = rate / PCM_RATE;
    this.taps = Math.ceil(HALF * Math.max(1, this.step));
    // Silence before the first sample, for the filter to reach back into.
    this.held = new Float32Array(this.taps);
    this.at = this.taps;
  }

  push(input: Float32Array): void {
    const all = new Float32Array(this.held.length + input.length);
    all.set(this.held);
    all.set(input, this.held.length);
    while (this.at + this.taps < all.length) {
      this.put(this.sample(all, this.at));
      this.at += this.step;
    }
    const keep = Math.max(0, Math.floor(this.at) - this.taps);
    this.held = all.slice(keep);
    this.at -= keep;
  }

  /** A windowed-sinc low-pass centred on `at`, cutting just under 8 kHz. */
  private sample(x: Float32Array, at: number): number {
    const cut = 0.92 / Math.max(1, this.step);
    const from = Math.ceil(at - this.taps);
    const to = Math.floor(at + this.taps);
    let sum = 0;
    let weight = 0;
    for (let i = from; i <= to; i++) {
      const d = i - at;
      const window = 0.5 + 0.5 * Math.cos((Math.PI * d) / (this.taps + 1));
      const a = Math.PI * d * cut;
      const w = (Math.abs(a) < 1e-9 ? 1 : Math.sin(a) / a) * window;
      sum += (x[i] ?? 0) * w;
      weight += w;
    }
    return sum / weight;
  }

  private put(v: number): void {
    this.out[this.filled++] = Math.max(-1, Math.min(1, v)) * 0x7fff;
    if (this.filled < MESSAGE_SAMPLES) return;
    this.send(this.out.buffer);
    this.out = new Int16Array(MESSAGE_SAMPLES);
    this.filled = 0;
  }
}

export interface OpenMic {
  close: () => void;
}

/**
 * Open the microphone and stream it. Call it in the tap itself, or the
 * browser may not let the sound run. `onLost`: it stopped by itself (unplugged,
 * or permission taken back).
 */
export async function openMic(send: (pcm: ArrayBuffer) => void, onLost: () => void): Promise<OpenMic> {
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const AC = w.AudioContext ?? w.webkitAudioContext;
  if (!AC || !navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't listen.");
  const audio = new AC();
  void audio.resume?.().catch(() => undefined);
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      // An instrument isn't noise: left on, these cut it out.
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    void audio.close?.().catch(() => undefined);
    throw err;
  }
  let closed = false;
  let node: ScriptProcessorNode;
  try {
    const pcm = new PcmStream(audio.sampleRate, send);
    const source = audio.createMediaStreamSource(stream);
    // As Ask's microphone: a script processor needs no module to load.
    node = audio.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = (e) => {
      if (!closed) pcm.push(e.inputBuffer.getChannelData(0));
    };
    source.connect(node);
    node.connect(audio.destination);
  } catch (err) {
    // Nobody has a way to close it yet: never leave it on.
    stream.getTracks().forEach((t) => t.stop());
    void audio.close?.().catch(() => undefined);
    throw err;
  }
  // A call, Siri or another app can pause it, with the page hidden or not:
  // it starts again as soon as the browser lets it.
  const wake = () => {
    if (document.visibilityState === "visible" && audio.state !== "running" && audio.state !== "closed") void audio.resume?.().catch(() => undefined);
  };
  document.addEventListener("visibilitychange", wake);
  audio.addEventListener?.("statechange", wake);
  window.addEventListener("focus", wake);
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("visibilitychange", wake);
    audio.removeEventListener?.("statechange", wake);
    window.removeEventListener("focus", wake);
    node.onaudioprocess = null;
    node.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    void audio.close?.().catch(() => undefined);
  };
  for (const t of stream.getTracks()) {
    t.addEventListener?.("ended", () => {
      if (closed) return;
      close();
      onLost();
    });
  }
  return { close };
}
