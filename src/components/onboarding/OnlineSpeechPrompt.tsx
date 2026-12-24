/**
 * Asks, once, whether live AI may listen online (docs/roadmap/HOSTED_SPEECH.md):
 * on a computer without Apple silicon, signed in to an organization whose
 * plan has online speech, with the AI switched on and able to run here.
 * Online, the AI follows songs as well as on a Mac; the service's audio goes
 * to our speech server while the AI is on, and nothing is kept. The answer
 * can be changed in Settings → AI.
 *
 * Held back during a service and while another first-run screen is up, so it
 * never lands in front of the projector; the others wait while it's up
 * (`onAskingChange`). Until it's answered, the AI listens on this computer
 * as before.
 */

import { useEffect, useRef, useState } from "react";
import { Globe } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useAiAvailability } from "@/lib/aiAvailability";
import { isAiEnabled, useAiEnabled } from "@/lib/aiPrefs";
import { loadAudioInputPrefs, resolveLiveAsr } from "@/lib/audioInputPrefs";
import { getSettings, hostedAiStatus, openLink, SETTINGS_CHANGED, updateSettings } from "@/lib/tauri";
import { PRIVACY_URL } from "@/lib/usage";

/** The plan's speech arrives with the AI key, within a minute of signing in. */
const CHECK_EVERY_MS = 60_000;

/** Whether to ask now: this computer would listen with Whisper on its
 * processor, unanswered, the AI is switched on, and the plan has speech.
 * `done` stops the checking: answered, or a computer that never needs
 * asking (Apple silicon, checked first so a Mac stops at once). */
export async function shouldAskOnlineSpeech(): Promise<{ ask: boolean; done: boolean }> {
  // Apple silicon always listens on the computer: nothing to ask there.
  const asr = await resolveLiveAsr(loadAudioInputPrefs());
  if (asr.backend !== "whisper") return { ask: false, done: true };
  const s = await getSettings();
  if (s.online_speech === true || s.online_speech === false) return { ask: false, done: true };
  if (!isAiEnabled()) return { ask: false, done: false };
  if (!(await hostedAiStatus()).speech) return { ask: false, done: false };
  return { ask: true, done: true };
}

export function OnlineSpeechPrompt({
  held,
  onAskingChange,
}: {
  held: boolean;
  /** Whether the question is on screen, so other first-run screens can wait their turn. */
  onAskingChange?: (asking: boolean) => void;
}) {
  const [asking, setAsking] = useState(false);
  const aiOn = useAiEnabled();
  const show = asking && !held && aiOn;

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const check = async () => {
      const r = await shouldAskOnlineSpeech().catch(() => ({ ask: false, done: false }));
      if (cancelled) return;
      if (r.ask) setAsking(true);
      if (r.done && timer !== undefined) window.clearInterval(timer);
      return r.done;
    };
    void check().then((done) => {
      if (!done && !cancelled) timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    });
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearInterval(timer);
    };
    // checked again the moment the AI is switched on, not up to a minute later
  }, [aiOn]);

  if (!show) return null; // (Ask's cleanup says it's gone)
  return <Ask onAskingChange={onAskingChange} onAnswered={() => setAsking(false)} />;
}

/** The question itself, once the engine is up and online speech would let the
 * AI run here: asking about something it can't use would be a decision with
 * no effect. */
function Ask({
  onAskingChange,
  onAnswered,
}: {
  onAskingChange?: (asking: boolean) => void;
  onAnswered: () => void;
}) {
  const { availability } = useAiAvailability();
  // Assist-only computers too: the AI listens there as well
  const ready = availability.kind === "ready" || (availability.kind === "too_slow" && availability.online === true);
  const [saving, setSaving] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    onAskingChange?.(ready);
    return () => onAskingChange?.(false);
  }, [ready, onAskingChange]);
  useEffect(() => {
    if (ready) primary.current?.focus();
  }, [ready]);
  if (!ready) return null;

  async function answer(online: boolean) {
    setSaving(true);
    try {
      const s = await getSettings();
      await updateSettings({ ...s, online_speech: online });
      window.dispatchEvent(new Event(SETTINGS_CHANGED));
      onAnswered();
    } catch {
      setSaving(false); // leave it up; they can answer again
    }
  }

  return (
    <div
      className="fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="online-speech-title"
    >
      <div className="w-full max-w-md rounded-lg border border-border bg-card p-5 text-foreground shadow-2xl">
        <h2 id="online-speech-title" className="flex items-center gap-2 text-base font-semibold">
          <Globe className="size-4" />
          Let the AI listen online?
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          On this computer the AI follows songs by listening online. While the AI is on, the
          service&rsquo;s audio is sent to our speech server to be turned into words. The audio
          isn&rsquo;t kept.
        </p>
        <p className="mt-3 text-xs text-muted-foreground">
          Change it any time in Settings &rarr; AI.{" "}
          <button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
            onClick={() => void openLink(PRIVACY_URL).catch(() => undefined)}
          >
            Privacy policy
          </button>
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => void answer(false)}>
            Not now
          </Button>
          <Button ref={primary} type="button" disabled={saving} onClick={() => void answer(true)}>
            Use online
          </Button>
        </div>
      </div>
    </div>
  );
}
