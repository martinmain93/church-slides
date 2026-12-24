/**
 * A service listening online keeps the AI when the key can't be renewed (no
 * internet), on a computer that can't run it by itself.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const live = vi.hoisted(() => ({
  handlers: new Map<string, Set<(m: unknown) => void>>(),
  speech: true,
}));
const send = (m: { kind: string }) => act(() => live.handlers.get(m.kind)?.forEach((h) => h(m)));

vi.mock("@/lib/sidecarConnection", () => ({
  getSharedConnection: () =>
    Promise.resolve({
      onMessage: (kind: string, h: (m: unknown) => void) => {
        if (!live.handlers.has(kind)) live.handlers.set(kind, new Set());
        live.handlers.get(kind)!.add(h);
        return () => live.handlers.get(kind)!.delete(h);
      },
    }),
}));
vi.mock("@/lib/sidecarClient", async (actual) => ({
  ...(await actual<object>()),
  requestSidecar: (m: { kind: string }) =>
    Promise.resolve(
      m.kind === "model_status"
        ? { backend: "whisper", model_size: "small.en", downloaded: true, download_mb: 0, needs_internet_while_running: false }
        : { verdict: "insufficient", reason: "Too slow." },
    ),
}));
vi.mock("@/lib/audioInputPrefs", async (actual) => ({
  ...(await actual<object>()),
  resolveLiveAsr: () => Promise.resolve({ backend: "whisper", model: "small.en" }),
}));
vi.mock("@/lib/tauri", async (actual) => ({
  ...(await actual<object>()),
  getAiEngineStatus: () => Promise.resolve({ state: "ready", port: 1 }),
  getSettings: () => Promise.resolve({ online_speech: true }),
  hostedAiStatus: () => Promise.resolve({ org_name: "O", speech: live.speech }),
}));

import { useAiAvailability } from "@/lib/aiAvailability";
import { SETTINGS_CHANGED } from "@/lib/tauri";

beforeEach(() => {
  live.speech = true;
});

it("keeps the AI for the service, and says so again only once it's over", async () => {
  const { result } = renderHook(() => useAiAvailability());
  const kind = () => result.current.availability.kind;
  await waitFor(() => expect(kind()).toBe("ready"));

  send({ kind: "audio_session_state", state: "running" } as never);
  send({ kind: "pipeline_health", speech_online: false } as never);
  live.speech = false; // the key ran out
  await act(async () => void window.dispatchEvent(new Event(SETTINGS_CHANGED)));
  expect(result.current.availability).toMatchObject({ kind: "ready", online: true });

  send({ kind: "audio_session_state", state: "stopped" } as never);
  await waitFor(() => expect(kind()).toBe("too_slow"));
});
