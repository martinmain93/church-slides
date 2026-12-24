/**
 * The model Ask uses, run for us by DeepInfra. One for everyone, chosen here
 * rather than by the person: a cheaper one (Qwen 3.5) answered a little
 * sooner, but stopped to ask more often and got more requests wrong
 * (docs/roadmap/ASSISTANT_NEXT.md). The server's gateway has to allow it
 * (church-slides-server `AI_MODELS.assistant`).
 */
export interface AssistantModel {
  id: string;
  /** How long it thinks before each answer (`reasoning_effort`). Thinking was
   * most of the wait (2026-12-03, "tell me about this week's setlist"): Kimi
   * 26 s by default, 3.9 s low, 1.5 s none. */
  effort: "none" | "low";
}

export const ASSISTANT_MODEL: AssistantModel = { id: "moonshotai/Kimi-K3.1-Pro", effort: "low" };
