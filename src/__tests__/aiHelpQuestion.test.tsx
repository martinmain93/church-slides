import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiHelpQuestion } from "@/components/presentation/AiHelpQuestion";
import { useMonitorCount } from "@/lib/presentation/useMonitorCount";

const setAiMode = vi.hoisted(() => vi.fn(async () => {}));
const monitorCount = vi.hoisted(() => vi.fn(async () => 1));
const ai = vi.hoisted(() => ({ assistOnly: false }));
vi.mock("@/lib/aiDecisions", async (real) => ({ ...(await real<object>()), setAiMode, useAiStatus: () => ({ mode: "assist" }) }));
vi.mock("@/lib/aiAvailability", async (real) => ({ ...(await real<object>()), useAiAvailability: () => ({ availability: { kind: "ready", ...ai } }) }));
vi.mock("@/lib/presentation/projection", async (real) => ({ ...(await real<object>()), monitorCount }));

beforeEach(() => {
  localStorage.clear();
  setAiMode.mockClear();
  ai.assistOnly = false;
});
afterEach(() => vi.useRealTimers());

const asked = () => screen.queryByText("Should the AI change the slides?");

describe("the first service with the AI on", () => {
  it("asks once, and hands over the slides only on a yes", async () => {
    render(<AiHelpQuestion />);
    fireEvent.click(screen.getByText("Change slides for me"));
    await waitFor(() => expect(setAiMode).toHaveBeenCalledTimes(1));
    expect(setAiMode).not.toHaveBeenCalledWith("assist");
    expect(asked()).toBeNull();
    cleanup();
    render(<AiHelpQuestion />);
    expect(asked()).toBeNull();
  });

  it("keeps helping, and doesn't ask again, on Assist me", () => {
    render(<AiHelpQuestion />);
    fireEvent.click(screen.getByText("Assist me"));
    expect(setAiMode).not.toHaveBeenCalled();
    cleanup();
    render(<AiHelpQuestion />);
    expect(asked()).toBeNull();
  });

  it("doesn't ask on a computer that can only assist", () => {
    ai.assistOnly = true;
    render(<AiHelpQuestion />);
    expect(asked()).toBeNull();
  });
});

it("notices a projector plugged in during the service", async () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useMonitorCount());
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current).toBe(1);
  monitorCount.mockResolvedValue(2);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(result.current).toBe(2);
});
