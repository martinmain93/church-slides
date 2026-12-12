import { act, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const handlers = new Map<string, (p: unknown) => void>();
vi.mock("@/lib/peerSync/usePeers", () => ({
  useTauriEvent: (event: string, handler: (p: unknown) => void) => handlers.set(event, handler),
}));

import { IncomingSync, PROMPT_TTL_MS, usePeerRequestsWaiting } from "@/components/peerSync/IncomingSync";
import { PEER_ACCESS_EVENT } from "@/lib/tauri";

describe("a request from another computer during a service", () => {
  it("waits until the service ends, so the room's screen and keys stay clear", () => {
    const props = { onImported: () => {}, onError: () => {} };
    const { rerender } = render(<IncomingSync {...props} held />);
    act(() => {
      handlers.get(PEER_ACCESS_EVENT)!({ request_id: "r1", from: { name: "Back row laptop" } });
    });
    expect(screen.queryByTestId("peer-prompt")).toBeNull();
    rerender(<IncomingSync {...props} held={false} />);
    expect(screen.getByTestId("peer-prompt")).toBeTruthy();
  });

  it("counts what's waiting, for the Nearby button, until the service ends", () => {
    const props = { onImported: () => {}, onError: () => {} };
    const count = renderHook(() => usePeerRequestsWaiting());
    const { rerender, unmount } = render(<IncomingSync {...props} held />);
    act(() => {
      handlers.get(PEER_ACCESS_EVENT)!({ request_id: "r3", from: { name: "Back row laptop" } });
    });
    expect(count.result.current).toBe(1);
    rerender(<IncomingSync {...props} held={false} />);
    expect(count.result.current).toBe(0);
    unmount();
  });

  it("drops a request that expired while the service ran", () => {
    const props = { onImported: () => {}, onError: () => {} };
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const { rerender } = render(<IncomingSync {...props} held />);
    act(() => {
      handlers.get(PEER_ACCESS_EVENT)!({ request_id: "r2", from: { name: "Back row laptop" } });
    });
    now.mockReturnValue(1_000_000 + PROMPT_TTL_MS + 1);
    rerender(<IncomingSync {...props} held={false} />);
    expect(screen.queryByTestId("peer-prompt")).toBeNull();
    now.mockRestore();
  });
});
