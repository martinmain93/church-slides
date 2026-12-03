/**
 * Ask's microphone: hear one request, stop at a pause (or a second tap), and
 * put the words in the box for the person to check and send.
 *
 * In a browser that has its own speech recognition (Chrome, Edge, Safari),
 * that hears it, and the words appear as they're said. Elsewhere (the desktop
 * app, Firefox), or once the browser's own has failed, the request is
 * recorded and turned into words through the organization's AI gateway.
 *
 * The microphone is opened only when the person taps it, and released as
 * soon as it stops listening.
 */

import type { AiKey } from "@/assistant/backend";

/** A pause this long after speaking ends the recording. */
const PAUSE_MS = 1_800;
/** Quieter than this is silence (RMS of the waveform, 0..1). */
const LOUD = 0.02;
const MAX_MS = 60_000;

export interface Recording {
  /** Stop now. Resolves with the audio, or null if nothing was said. */
  stop: () => Promise<Blob | null>;
  /** Resolves when the recording stops by itself or by `stop`. */
  done: Promise<Blob | null>;
}

export function canRecord(): boolean {
  return typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

export async function startRecording(): Promise<Recording> {
  if (!canRecord()) throw new Error("This browser can't record.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported?.(t));
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  recorder.addEventListener("dataavailable", (e) => e.data.size > 0 && chunks.push(e.data));

  const audio = new AudioContext();
  void audio.resume();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 512;
  audio.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  let spoke = false;
  let quietMs = 0;
  const started = Date.now();

  let finish: (b: Blob | null) => void = () => {};
  const done = new Promise<Blob | null>((resolve) => (finish = resolve));
  let stopping: Promise<Blob | null> | null = null;

  const timer = window.setInterval(() => {
    analyser.getByteTimeDomainData(samples);
    let sum = 0;
    for (const v of samples) sum += ((v - 128) / 128) ** 2;
    if (Math.sqrt(sum / samples.length) >= LOUD) {
      spoke = true;
      quietMs = 0;
    } else if (spoke) quietMs += 100;
    if ((spoke && quietMs >= PAUSE_MS) || Date.now() - started > MAX_MS) void stop();
  }, 100);

  function stop(): Promise<Blob | null> {
    stopping ??= (async () => {
      window.clearInterval(timer);
      if (recorder.state === "recording") {
        const stopped = new Promise((r) => recorder.addEventListener("stop", r, { once: true }));
        recorder.stop();
        await stopped;
      }
      stream.getTracks().forEach((t) => t.stop());
      await audio.close().catch(() => undefined);
      const blob = spoke && chunks.length > 0 ? new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" }) : null;
      finish(blob);
      return blob;
    })();
    return stopping;
  }

  // A timeslice flushes the first frames, so the opening words aren't lost.
  recorder.start(100);
  return { stop, done };
}

/** What was heard: the words, when the browser recognised them itself, or
 * the audio, to be turned into words by the gateway (`transcribe`). */
export type Heard = { text: string } | { audio: Blob };

export interface Listening {
  /** Stop now; `done` resolves with what was heard so far. */
  stop: () => void;
  /** What was heard, or null if nothing was said. */
  done: Promise<Heard | null>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

/** The browser's own speech recognition, on the web only: the desktop app's
 * web views list it but can't use it. */
function recognitionClass(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined" || "__TAURI_INTERNALS__" in window) return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Set when the browser's own recognition fails in a way that will keep
 * failing (no service behind it, as in Brave, or Siri off in Safari): from
 * then on this page records and uses the gateway. */
let browserSpeechBroken = false;

/** Errors that mean the browser's recognition can't work here at all. */
const BROKEN = new Set(["network", "service-not-allowed", "language-not-supported", "audio-capture"]);

export function canListen(): boolean {
  return (recognitionClass() !== null && !browserSpeechBroken) || canRecord();
}

/** Start hearing one request. `onWords` gets the words so far while the
 * browser recognises them itself. */
export async function startListening(onWords: (text: string) => void = () => {}): Promise<Listening> {
  const Recognition = browserSpeechBroken ? null : recognitionClass();
  if (!Recognition) {
    const r = await startRecording();
    return { stop: () => void r.stop(), done: r.done.then((audio) => (audio ? { audio } : null)) };
  }
  const rec = new Recognition();
  rec.lang = navigator.language?.toLowerCase().startsWith("en") ? navigator.language : "en-US";
  rec.continuous = false;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let text = "";
  let failure: Error | null = null;
  const done = new Promise<Heard | null>((resolve, reject) => {
    rec.onresult = (e) => {
      text = Array.from(e.results, (r) => r[0]?.transcript ?? "").join("").trim();
      onWords(text);
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed") failure = new DOMException("Microphone not allowed", "NotAllowedError");
      else if (BROKEN.has(e.error)) {
        browserSpeechBroken = true;
        failure = new Error("Couldn't hear that. Tap the microphone to try again.");
      }
      // "no-speech" and "aborted" just end with whatever was heard
    };
    rec.onend = () => (failure ? reject(failure) : resolve(text ? { text } : null));
  });
  rec.start();
  return { stop: () => rec.stop(), done };
}

/** The words in a recording, through the gateway's speech recognition. */
export async function transcribe(key: AiKey, audio: Blob): Promise<string> {
  const form = new FormData();
  form.set("model", "whisper-large-v3-turbo");
  form.set("language", "en");
  form.set("file", new File([audio], audio.type.includes("mp4") ? "request.mp4" : "request.webm", { type: audio.type }));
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
