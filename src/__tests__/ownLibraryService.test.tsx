/** A service from this computer's own library is no organization's. */
import { cleanup, render, renderHook, screen, waitFor, act } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { BandScreensButton } from "@/components/band/BandScreensButton";
import { hostedRoom } from "@/lib/band/hostedRoom";
import { useBandHost, type BandHostApi } from "@/lib/band/useBandHost";
import { mockTauri } from "@/lib/mockTauri";
import { buildContext } from "@/lib/presentation/state";
import { ToastProvider } from "@/lib/toast";

const ctx = buildContext({ id: "sl", name: "Sunday", created_at: 0, last_used_at: null, items: [] });
const host = () => renderHook(() => useBandHost({ ctx, itemIdx: 0, slideIdx: 0, blankMode: "none", jumpTo: () => undefined } as never), { wrapper: ToastProvider });
const libraries = (open: string) =>
  vi.spyOn(mockTauri, "list_libraries").mockResolvedValue([
    { id: "this-computer", name: "This computer", kind: "computer", open: open === "this-computer" },
    { id: "o1", name: "Grace Chapel", kind: "organization", open: open === "o1" },
  ]);

beforeEach(async () => void (await mockTauri.account_sign_in()));
afterEach(async () => {
  cleanup();
  hostedRoom.stop();
  vi.restoreAllMocks();
  await mockTauri.account_sign_out();
});

it("leaves the organization's room a service before it opened", async () => {
  libraries("o1");
  const before = host();
  await waitFor(() => expect(hostedRoom.getState().org?.orgId).toBe("o1"));
  before.unmount();
  expect(hostedRoom.getState().org?.orgId).toBe("o1"); // stays open between services

  libraries("this-computer");
  const { result } = host();
  await waitFor(() => expect(hostedRoom.getState().org).toBeNull());
  expect(result.current.notFollowing).toEqual(["Grace Chapel"]);
});

it("says in the band screens panel that band links don't follow it", () => {
  const band: BandHostApi = { info: null, clients: 0, leaders: 0, start: async () => undefined, error: null, notFollowing: ["Grace Chapel"] };
  render(<BandScreensButton band={band} />, { wrapper: ToastProvider });
  act(() => screen.getByTestId("band-screens-button").click());
  expect(screen.getByTestId("not-following-note")).toHaveTextContent("Grace Chapel's band links don't follow this service");
});
