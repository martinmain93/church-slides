/**
 * Which model Ask uses: this device's choice, in Account. The server's
 * gateway allows the same ones (church-slides-server `AI_MODELS.assistant`);
 * DeepInfra runs them for us.
 */

import { useSyncExternalStore } from "react";

// `effort` is how long the model thinks before each answer. Thinking was most
// of the wait (2026-12-03, "tell me about this week's setlist"): Kimi 26 s by
// default, 3.9 s low, 1.5 s none; Qwen ignores "low" (2,000 tokens, 33 s) and
// took 2.0 s with none.
export const ASSISTANT_MODELS = [
  // Kimi K3.1 Pro: read handwritten lists best in trials (docs/roadmap/ASSISTANT.md).
  { id: "moonshotai/Kimi-K3.1-Pro", label: "Careful", hint: "The default. Reads photos well and sees a job through.", effort: "low" },
  // Qwen 3.5: about a quarter of the price, but stopped to ask more often.
  { id: "Qwen/Qwen3.5-397B-A17B", label: "Quick", hint: "Answers sooner, but more often stops to ask first.", effort: "none" },
] as const;

/** How long a model thinks before answering (`reasoning_effort`). */
export function effortOf(model: AssistantModel): string {
  return ASSISTANT_MODELS.find((m) => m.id === model)?.effort ?? "low";
}

export type AssistantModel = (typeof ASSISTANT_MODELS)[number]["id"];

export const DEFAULT_ASSISTANT_MODEL: AssistantModel = "moonshotai/Kimi-K3.1-Pro";

const KEY = "church-slides.assistant-model";
const listeners = new Set<() => void>();

export function assistantModel(): AssistantModel {
  try {
    const saved = localStorage.getItem(KEY);
    if (ASSISTANT_MODELS.some((m) => m.id === saved)) return saved as AssistantModel;
  } catch {
    // Storage off: the default.
  }
  return DEFAULT_ASSISTANT_MODEL;
}

export function setAssistantModel(model: AssistantModel): void {
  try {
    localStorage.setItem(KEY, model);
  } catch {
    // Storage off: this session only (it isn't kept anywhere else).
  }
  listeners.forEach((l) => l());
}

export function useAssistantModel(): AssistantModel {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    assistantModel,
    () => DEFAULT_ASSISTANT_MODEL,
  );
}
