/** The AI rests while ProPresenter has the projector and isn't ours to move. */

import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const requestSidecar = vi.hoisted(() => vi.fn(async (_msg: unknown) => undefined));
vi.mock("@/lib/sidecarClient", () => ({ requestSidecar }));

import { usePausedAi } from "@/lib/aiDecisions";

type Mode = Parameters<typeof usePausedAi>[1];
const hook = (mode: Mode) =>
  renderHook((p: { paused: boolean; mode: Mode }) => usePausedAi(p.paused, p.mode), { initialProps: { paused: false, mode } });
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const modes = () => requestSidecar.mock.calls.map(([m]) => (m as { mode: Mode }).mode);

beforeEach(() => requestSidecar.mockClear());

it("switches the AI off for the pause, and back to what it was", async () => {
  const { rerender } = hook("active");
  rerender({ paused: true, mode: "active" });
  rerender({ paused: true, mode: "off" });
  rerender({ paused: false, mode: "off" });
  await settle();
  expect(modes()).toEqual(["off", "active"]);
});

it("keeps a mode picked during the pause, and leaves an AI that's off alone", async () => {
  const { rerender } = hook("active");
  rerender({ paused: true, mode: "active" });
  rerender({ paused: true, mode: "assist" });
  rerender({ paused: false, mode: "assist" });
  await settle();
  expect(modes()).toEqual(["off"]);

  requestSidecar.mockClear();
  const off = hook("off");
  off.rerender({ paused: true, mode: "off" });
  off.rerender({ paused: false, mode: "off" });
  await settle();
  expect(modes()).toEqual([]);
});

it("asks again when the service was too young to be told", async () => {
  vi.useFakeTimers();
  requestSidecar.mockRejectedValueOnce(new Error("no active session"));
  const { rerender } = hook("active");
  rerender({ paused: true, mode: "active" });
  await act(async () => void (await vi.advanceTimersByTimeAsync(2100)));
  expect(modes()).toEqual(["off", "off"]);
  vi.useRealTimers();
});
