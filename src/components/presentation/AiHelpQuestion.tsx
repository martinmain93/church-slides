/**
 * Asked once, at the first service run from the operator view with the AI on:
 * should it change the slides, or only point? Until it's answered the AI
 * assists, so nothing on the projector moves by itself. Not a modal: the
 * arrow keys and the slides keep working around it.
 */

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { setAiMode, useAiStatus } from "@/lib/aiDecisions";
import { useAiAvailability } from "@/lib/aiAvailability";
import { aiOnMode, operatorModeChosen, saveOperatorOnMode, type AIOnMode } from "@/lib/aiPrefs";
import { useOptionalToast } from "@/lib/toast";

export function AiHelpQuestion() {
  const status = useAiStatus();
  const { availability } = useAiAvailability();
  const toast = useOptionalToast();
  const [answered, setAnswered] = useState(operatorModeChosen);
  // A computer that can only assist has nothing to choose.
  const canDrive = availability.kind === "ready" && !availability.assistOnly;
  if (answered || !canDrive || status?.mode !== "assist" || operatorModeChosen()) return null;

  async function answer(mode: AIOnMode) {
    setAnswered(true);
    saveOperatorOnMode(mode);
    if (mode === "assist") return;
    try {
      await setAiMode(mode);
    } catch {
      toast?.error("The AI couldn't switch. Press the AI button to try again.");
    }
  }

  return (
    <div
      role="dialog"
      aria-labelledby="ai-help-title"
      className="absolute inset-x-0 bottom-6 z-40 mx-auto w-full max-w-md rounded-lg border border-border bg-card p-4 text-foreground shadow-2xl"
    >
      <h2 id="ai-help-title" className="text-sm font-semibold">
        Should the AI change the slides?
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        It can follow the singing and change them for you, or just point out where the band is. Switch any time with
        the AI button at the top.
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void answer("assist")}>
          Assist me
        </Button>
        <Button type="button" size="sm" onClick={() => void answer(aiOnMode())}>
          Change slides for me
        </Button>
      </div>
    </div>
  );
}
