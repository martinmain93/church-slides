/**
 * Ask's microphone: hear one request, stop at a pause (or a second tap), and
 * put the words in the box for the person to check and send.
 *
 * The same on every surface: the microphone opens the moment it's tapped,
 * every sound from the first one it delivers is kept, and the whole clip is
 * turned into words through the organization's AI gateway when it stops.
 * (The browser's own speech recognition was used before, but it takes a
 * second or so to start hearing and can't be handed what came before, so
 * the first words were lost.)
 *
 * The microphone is opened only when the person taps it, and released as
 * soon as it stops.
 */

import type { AiKey } from "@/assistant/backend";

/** A pause this long after speaking ends the recording. */
const PAUSE_MS = 1_800;
/** Quieter than this is silence (RMS of the waveform, 0..1). */
const LOUD = 0.02;
const MAX_MS = 60_000;
/** Frames of pure zeros are a microphone still waking up, not sound. Past
 * this long of them it's taken as on (a muted microphone, say). */
const WAKE_MS = 1_500;
/** What the gateway gets: 16 kHz mono, all speech recognition needs. */
const RATE = 16_000;

export interface Recording {
  /** Stop now; `done` resolves with what was recorded. */
  stop: () => void;
  /** The recording (WAV), or null if nothing was said. Rejects if the
   * microphone couldn't be opened. */
  done: Promise<Blob | null>;
  /** How loud it is now, 0..1, for the level meter. */
  level: () => number;
}

type AudioContextClass = typeof AudioContext;

function audioContextClass(): AudioContextClass | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: AudioContextClass; webkitAudioContext?: AudioContextClass };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export function canRecord(): boolean {
  return audioContextClass() !== null && typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

/**
 * Open the microphone and record one request. Call it in the tap itself:
 * nothing is awaited before the microphone is asked for. `onCapturing` is
 * called once sound is actually coming in, and not before.
 */
export function startRecording({ onCapturing }: { onCapturing?: () => void } = {}): Recording {
  const AC = audioContextClass();
  if (!AC || !navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't record.");
  // Made and resumed in the tap, so the browser lets it run.
  const audio = new AC();
  void audio.resume?.().catch(() => undefined);

  const chunks: Float32Array[] = [];
  let capturing = false;
  let wokenMs = 0;
  let recordedMs = 0;
  let spoke = false;
  let quietMs = 0;
  let loudness = 0;
  let stopped = false;
  let stream: MediaStream | null = null;
  let node: ScriptProcessorNode | null = null;

  let finish: (b: Blob | null) => void = () => {};
  let fail: (e: unknown) => void = () => {};
  const done = new Promise<Blob | null>((resolve, reject) => ((finish = resolve), (fail = reject)));

  const release = () => {
    if (node) node.onaudioprocess = null;
    node?.disconnect();
    stream?.getTracks().forEach((t) => t.stop());
    void audio.close?.().catch(() => undefined);
  };

  function stop() {
    if (stopped) return;
    stopped = true;
    release();
    finish(spoke && chunks.length > 0 ? toWav(chunks, audio.sampleRate) : null);
  }

  navigator.mediaDevices
    .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    .then((s) => {
      stream = s;
      if (stopped) return release();
      const source = audio.createMediaStreamSource(s);
      // A script processor, not a worklet: it needs no module to load, and
      // the work in it is a copy and a sum.
      node = audio.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = (e) => {
        if (stopped) return;
        const data = e.inputBuffer.getChannelData(0);
        const ms = (data.length / audio.sampleRate) * 1000;
        if (!capturing) {
          wokenMs += ms;
          if (!data.some((v) => v !== 0) && wokenMs < WAKE_MS) return;
          capturing = true;
          onCapturing?.();
        }
        chunks.push(new Float32Array(data));
        recordedMs += ms;
        let sum = 0;
        for (const v of data) sum += v * v;
        const rms = Math.sqrt(sum / data.length);
        loudness = rms;
        if (rms >= LOUD) {
          spoke = true;
          quietMs = 0;
        } else if (spoke) quietMs += ms;
        if ((spoke && quietMs >= PAUSE_MS) || recordedMs > MAX_MS) stop();
      };
      source.connect(node);
      // A script processor only runs while connected; it outputs silence.
      node.connect(audio.destination);
    })
    .catch((err) => {
      stopped = true;
      release();
      fail(err);
    });

  // Speech sits around 0.02–0.3 RMS: a square root spreads it over the meter.
  const level = () => (stopped ? 0 : Math.min(1, Math.max(0, (Math.sqrt(loudness) - 0.05) * 2.2)));
  return { stop, done, level };
}

/** Mono samples at `rate` as a 16-bit WAV at 16 kHz. */
export function toWav(chunks: Float32Array[], rate: number): Blob {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  // Down to 16 kHz by averaging each step's samples (enough of a filter for speech).
  const step = rate / RATE;
  const out = step > 1 ? Math.floor(total / step) : total;
  const pcm = new Int16Array(out);
  for (let i = 0; i < out; i++) {
    let v: number;
    if (step > 1) {
      const from = Math.floor(i * step);
      const to = Math.max(from + 1, Math.floor((i + 1) * step));
      let sum = 0;
      for (let j = from; j < to; j++) sum += all[j]!;
      v = sum / (to - from);
    } else v = all[i]!;
    pcm[i] = Math.max(-1, Math.min(1, v)) * 0x7fff;
  }
  const outRate = step > 1 ? RATE : rate;
  const header = new DataView(new ArrayBuffer(44));
  const text = (o: number, s: string) => [...s].forEach((ch, i) => header.setUint8(o + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  header.setUint32(4, 36 + pcm.byteLength, true);
  text(8, "WAVE");
  text(12, "fmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 1, true); // mono
  header.setUint32(24, outRate, true);
  header.setUint32(28, outRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  text(36, "data");
  header.setUint32(40, pcm.byteLength, true);
  return new Blob([header.buffer, pcm.buffer], { type: "audio/wav" });
}

/** The words in a recording, through the gateway's speech recognition. */
export async function transcribe(key: AiKey, audio: Blob): Promise<string> {
  const form = new FormData();
  form.set("model", "whisper-large-v3-turbo");
  form.set("language", "en");
  const name = audio.type.includes("wav") ? "request.wav" : audio.type.includes("mp4") ? "request.mp4" : "request.webm";
  form.set("file", new File([audio], name, { type: audio.type }));
  let res: Response;
  try {
    res = await fetch(`${key.baseUrl.replace(/\/$/, "")}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key.key}`, "X-Church-Slides-Feature": "agent" },
      body: form,
    });
  } catch {
    throw new Error("Can't reach Church Slides. Check the connection and try again.");
  }
  const body = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } };
  // Our own words for a limit (the allowance, too many at once); never a provider's.
  if (res.status === 429 && body.error?.message) throw new Error(body.error.message);
  if (!res.ok) throw new Error("Couldn't hear that. Try again, or type it.");
  return (body.text ?? "").trim();
}
