/**
 * The hosted models spoken instructions can run on, and whether each can be
 * reached (the organization's AI, or a key of one's own). See
 * `decision.instruction_models` for the catalog itself. Request/response
 * (`refreshInstructionModels`): it needs a fresh read of the keys, not
 * something the sidecar broadcasts unprompted.
 */

import { createLiveStore, useLiveStore } from "@/lib/liveStore";
import { getSharedConnection } from "@/lib/sidecarConnection";
import { requestSidecar } from "@/lib/sidecarClient";
import type {
  InstructionModelInfo,
} from "@/types/generated";

export interface InstructionModelsState {
  models: InstructionModelInfo[];
  activeModelId: string;
  /** Whether a successful list has ever landed this session. */
  seen: boolean;
}

const EMPTY: InstructionModelsState = {
  models: [],
  activeModelId: "",
  seen: false,
};

const store = createLiveStore<InstructionModelsState>(EMPTY);

export function useInstructionModels(): InstructionModelsState {
  return useLiveStore(store);
}

/** Fetch a fresh read. Call on tab mount and after a key is saved. */
export async function refreshInstructionModels(): Promise<void> {
  const reply = await requestSidecar({
    kind: "list_instruction_models",
  });
  store.set({
    models: reply.models,
    activeModelId: reply.active_model_id,
    seen: true,
  });
}

export async function setInstructionModel(modelId: string): Promise<void> {
  const conn = await getSharedConnection();
  await conn.request({ kind: "set_instruction_model", model_id: modelId });
  await refreshInstructionModels();
}

export async function setInstructionModelApiKey(
  provider: string,
  apiKey: string,
): Promise<void> {
  const conn = await getSharedConnection();
  await conn.request({
    kind: "set_instruction_model_api_key",
    provider,
    api_key: apiKey,
  });
  await refreshInstructionModels();
}
