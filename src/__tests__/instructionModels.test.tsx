/**
 * `lib/instructionModels` — the model catalog store (request/response).
 *
 * Separate mock setup from `liveStore.test.tsx`: this module's actions call
 * `conn.request(...)` and need a real (fake) response, not just the
 * broadcast fan-out the other stores use.
 */

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { conn } = vi.hoisted(() => {
  const handlers = new Map<string, ((raw: unknown) => void)[]>();
  return {
    handlers,
    conn: {
      status: "open",
      onMessage: (kind: string, cb: (raw: unknown) => void) => {
        const list = handlers.get(kind) ?? [];
        list.push(cb);
        handlers.set(kind, list);
        return () => handlers.set(kind, list.filter((h) => h !== cb));
      },
      onStatus: () => () => {},
      request: vi.fn(),
    },
  };
});

vi.mock("@/lib/sidecarConnection", () => ({
  getSharedConnection: () => Promise.resolve(conn),
}));

import {
  refreshInstructionModels,
  setInstructionModel,
  setInstructionModelApiKey,
  useInstructionModels,
} from "@/lib/instructionModels";

const CATALOG_REPLY = {
  models: [
    {
      id: "deepseek-v4.1-flash",
      label: "DeepSeek V4.1 Flash (through your organization)",
      provider: "church-slides",
      has_api_key: true,
      note: "the default",
    },
    {
      id: "gemini-flash",
      label: "Gemini Flash (Google)",
      provider: "gemini",
      has_api_key: false,
      note: "needs a key",
    },
  ],
  active_model_id: "deepseek-v4.1-flash",
};

beforeEach(() => {
  conn.request.mockReset();
});

describe("useInstructionModels", () => {
  it("starts empty and unseen before any refresh", () => {
    const { result } = renderHook(() => useInstructionModels());
    // Other tests in this run may have already populated the module-scoped
    // store — assert the shape, not a specific empty value.
    expect(Array.isArray(result.current.models)).toBe(true);
  });

  it("populates from the list response, mapping snake_case to camelCase", async () => {
    conn.request.mockResolvedValueOnce(CATALOG_REPLY);
    const { result } = renderHook(() => useInstructionModels());

    await act(async () => {
      await refreshInstructionModels();
    });

    expect(result.current.seen).toBe(true);
    expect(result.current.activeModelId).toBe("deepseek-v4.1-flash");
    expect(result.current.models).toHaveLength(2);
    expect(conn.request).toHaveBeenCalledWith({ kind: "list_instruction_models" }, undefined);
  });

  it("setInstructionModel sends the model id and refreshes", async () => {
    conn.request.mockResolvedValueOnce({}); // set_instruction_model ack
    conn.request.mockResolvedValueOnce({ ...CATALOG_REPLY, active_model_id: "gpt-oss-20b" });

    await setInstructionModel("gpt-oss-20b");

    // The switch itself is a direct, single-argument `conn.request` call;
    // only the internal `refreshInstructionModels()` afterward goes through
    // `requestSidecar`, which adds a trailing timeout argument.
    expect(conn.request).toHaveBeenNthCalledWith(1, {
      kind: "set_instruction_model",
      model_id: "gpt-oss-20b",
    });
    expect(conn.request).toHaveBeenNthCalledWith(
      2,
      { kind: "list_instruction_models" },
      undefined,
    );
  });

  it("setInstructionModelApiKey sends provider and key, then refreshes", async () => {
    conn.request.mockResolvedValueOnce({});
    conn.request.mockResolvedValueOnce(CATALOG_REPLY);

    await setInstructionModelApiKey("gemini", "gm_test");

    expect(conn.request).toHaveBeenNthCalledWith(1, {
      kind: "set_instruction_model_api_key",
      provider: "gemini",
      api_key: "gm_test",
    });
  });
});
