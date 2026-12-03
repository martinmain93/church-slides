/**
 * Whether the song editor's model-backed next-chord suggestions are shown at
 * all (not shipped: `FEATURES.chordModelSuggestions`).
 *
 * They go through the organization's AI allowance, so when not signed in to
 * one, or with the AI switched off, they're hidden rather than shown and failing
 * ("hide it until it's used"). The local Suggest rules need neither and
 * stay.
 */

import { useEffect } from "react";

import { useAiEnabled } from "@/lib/aiPrefs";
import { refreshInstructionModels, useInstructionModels } from "@/lib/instructionModels";

export function useChordAi(): boolean {
  const aiEnabled = useAiEnabled();
  const models = useInstructionModels();

  useEffect(() => {
    if (aiEnabled && !models.seen) refreshInstructionModels().catch(() => undefined);
  }, [aiEnabled, models.seen]);

  return aiEnabled && models.models.some((m) => m.provider === "church-slides" && m.has_api_key);
}
