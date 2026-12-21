import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountSettings } from "@/components/settings/AccountSettings";
import { TeamLibraryOpener } from "@/components/TeamLibraryOpener";
import { ConfirmProvider } from "@/lib/confirm";
import { mockTauri } from "@/lib/mockTauri";
import { showTeamLibrary } from "@/lib/teamLibrary";
import { ToastProvider } from "@/lib/toast";

const onOpened = vi.fn();
const app = (held = false) => (
  <ToastProvider>
    <ConfirmProvider>
      <AccountSettings />
      <TeamLibraryOpener held={held} onOpened={onOpened} />
    </ConfirmProvider>
  </ToastProvider>
);

const COMPUTER = { id: "this-computer", name: "This computer", kind: "computer", open: true };
const grace = { orgId: "o1", orgName: "Grace Chapel" };
const hope = { orgId: "o2", orgName: "Hope Church" };

let open: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  onOpened.mockClear();
  open = vi.spyOn(mockTauri, "open_library");
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await mockTauri.account_sign_out();
});

describe("showing the organization's library", () => {
  it("opens it on signing in, and says so", async () => {
    render(app());
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/Now showing Grace Chapel's library\. This computer's own songs are still here/)).toBeInTheDocument();
    expect(open).toHaveBeenCalledWith({ id: "o1" });
    expect(onOpened).toHaveBeenCalledOnce();
  });

  it("leaves an organization's library that's already open alone", async () => {
    vi.spyOn(mockTauri, "list_libraries").mockResolvedValue([
      { ...COMPUTER, open: false },
      { id: "o1", name: "Grace Chapel", kind: "organization", open: true },
    ]);
    render(app());
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await screen.findByText("Ada");
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(open).not.toHaveBeenCalled();
  });

  it("opens it once someone adds a person who was waiting", async () => {
    const signedIn = await mockTauri.account_sign_in();
    const none = { ...signedIn, memberships: [] };
    const refresh = vi.spyOn(mockTauri, "account_refresh").mockResolvedValue(none as never);
    vi.spyOn(mockTauri, "account_status").mockResolvedValue(none as never);
    render(app());
    expect(await screen.findByText(/add ada@example.org to theirs/)).toBeInTheDocument();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(open).not.toHaveBeenCalled();
    refresh.mockResolvedValue(signedIn as never);
    fireEvent.focus(window);
    await waitFor(() => expect(open).toHaveBeenCalledWith({ id: "o1" }));
  });

  it("asks which, in several organizations", async () => {
    render(app());
    act(() => showTeamLibrary([grace, hope]));
    expect(screen.getByRole("dialog", { name: "Which library should this computer show?" })).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Hope Church" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ id: "o2" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the one an invite was for", async () => {
    await mockTauri.account_sign_in();
    render(app());
    fireEvent.click(await screen.findByRole("button", { name: "Join with an invite" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Join with an invite" }), { target: { value: "csi_abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ id: "o2" }));
  });

  it("waits for the service to end, and forgets it on signing out", async () => {
    const { rerender } = render(app(true));
    act(() => showTeamLibrary([grace]));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(open).not.toHaveBeenCalled();
    rerender(app(false));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ id: "o1" }));

    open.mockClear();
    rerender(app(true));
    act(() => showTeamLibrary([grace]));
    act(() => showTeamLibrary([]));
    rerender(app(false));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(open).not.toHaveBeenCalled();
  });

  it("offers this computer's songs to an owner's empty organization instead", async () => {
    vi.spyOn(mockTauri, "can_move_library").mockResolvedValue(true as never);
    render(app());
    act(() => showTeamLibrary([grace]));
    expect(await screen.findByText("Use this computer's library for Grace Chapel?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(open).not.toHaveBeenCalled();
    expect(onOpened).not.toHaveBeenCalled();
  });
});
