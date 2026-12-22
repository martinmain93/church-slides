import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { AccountSettings } from "@/components/settings/AccountSettings";
import { TeamLibraryOpener } from "@/components/TeamLibraryOpener";
import { announceAccount } from "@/lib/account";
import { useAccountWatch } from "@/lib/accountWatch";
import { Invitations } from "@/components/Invitations";
import { ConfirmProvider } from "@/lib/confirm";
import { mockTauri } from "@/lib/mockTauri";
import { answerAndShow, showTeamLibrary } from "@/lib/teamLibrary";
import { ToastProvider } from "@/lib/toast";

const onOpened = vi.fn();
const OK = { org_id: null, state: "off" as const, waiting: 0, message: null, downloading: false };
/** What the app shell does. `page`: whether Settings → Account is open. */
function Shell({ held, page, refused }: { held: boolean; page: boolean; refused?: string }) {
  const { waiting, invitations } = useAccountWatch(refused ? { ...OK, org_id: "o1", state: "error", message: refused } : OK);
  return (
    <>
      {!page && <Invitations invitations={invitations} onAnswer={answerAndShow} />}
      {waiting && <p>waiting: {waiting}</p>}
      {page && <AccountSettings />}
      <TeamLibraryOpener held={held} onOpened={onOpened} />
    </>
  );
}
const app = (held = false, page = true, refused?: string) => (
  <ToastProvider>
    <ConfirmProvider>
      <Shell held={held} page={page} refused={refused} />
    </ConfirmProvider>
  </ToastProvider>
);

const COMPUTER = { id: "this-computer", name: "This computer", kind: "computer", open: true };
const grace = { orgId: "o1", orgName: "Grace Chapel" };
const hope = { orgId: "o2", orgName: "Hope Church" };

let open: MockInstance<typeof mockTauri.open_library>;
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

  it("notices being added from any page, not only Settings", async () => {
    const signedIn = await mockTauri.account_sign_in();
    const none = { ...signedIn, memberships: [] };
    const refresh = vi.spyOn(mockTauri, "account_refresh").mockResolvedValue(none as never);
    vi.spyOn(mockTauri, "account_status").mockResolvedValue(none as never);
    render(app(false, false));
    expect(await screen.findByText("waiting: ada@example.org")).toBeInTheDocument();
    refresh.mockResolvedValue(signedIn as never);
    fireEvent.focus(window);
    await waitFor(() => expect(open).toHaveBeenCalledWith({ id: "o1" }));
    expect(screen.queryByText(/^waiting/)).toBeNull();
  });

  it.each([true, false])("asks someone already in an organization before joining another (Join: %s)", async (join) => {
    const account = await mockTauri.account_sign_in();
    (account as { invitations: unknown[] }).invitations = [{ id: "i1", orgId: "o2", orgName: "Hope Church", role: "operator" }];
    render(app(false, false));
    expect(await screen.findByText(/wants to add you to its team as operator/)).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: join ? "Join Hope Church" : /^No thanks/ }));
    await waitFor(() => expect(screen.queryByText(/wants to add you/)).toBeNull());
    if (join) expect(await screen.findByText(/Now showing Hope Church's library/)).toBeInTheDocument();
    else expect(open).not.toHaveBeenCalled();
    expect((await mockTauri.account_status()).memberships.some((m: { orgId: string }) => m.orgId === "o2")).toBe(join);
  });

  it.each([false, true])("goes back to this computer's own library once taken out of the organization, after the service (added back meanwhile: %s)", async (addedBack) => {
    const signedIn = await mockTauri.account_sign_in();
    vi.spyOn(mockTauri, "list_libraries").mockResolvedValue([
      { ...COMPUTER, open: false },
      { id: "o1", name: "Grace Chapel", kind: "organization", open: true },
    ]);
    const { rerender } = render(app(true, false));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    const none = { ...signedIn, memberships: [] } as never;
    vi.spyOn(mockTauri, "account_refresh").mockResolvedValue(none);
    const status = vi.spyOn(mockTauri, "account_status").mockResolvedValue(none);
    rerender(app(true, false, "No such organization."));
    await screen.findByText(/^waiting/);
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(open).not.toHaveBeenCalled();
    if (addedBack) status.mockResolvedValue(signedIn);
    rerender(app(false, false, "No such organization."));
    if (addedBack) {
      await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
      expect(open).not.toHaveBeenCalled();
      expect(screen.queryByText(/no longer has access/)).toBeNull();
      return;
    }
    expect(await screen.findByText(/no longer has access to Grace Chapel/)).toBeInTheDocument();
    expect(open).toHaveBeenCalledWith({ id: "this-computer" });
  });

  const graceOpen = [
    { ...COMPUTER, open: false },
    { id: "o1", name: "Grace Chapel", kind: "organization", open: true },
  ];

  it("goes back to it at the start, if the person was taken out while the app was closed", async () => {
    const signedIn = await mockTauri.account_sign_in();
    const none = { ...signedIn, memberships: [] };
    vi.spyOn(mockTauri, "account_status").mockResolvedValue(none as never);
    vi.spyOn(mockTauri, "account_refresh").mockResolvedValue(none as never);
    vi.spyOn(mockTauri, "list_libraries").mockResolvedValue(graceOpen);
    render(app(false, false));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ id: "this-computer" }));
  });

  it("goes back to it when someone in no organization signs in on a shared computer", async () => {
    vi.spyOn(mockTauri, "list_libraries").mockResolvedValue(graceOpen);
    render(app(false, false));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    // signed out: the library stays as it was
    expect(open).not.toHaveBeenCalled();
    const signedIn = await mockTauri.account_sign_in();
    vi.spyOn(mockTauri, "account_status").mockResolvedValue({ ...signedIn, memberships: [] } as never);
    act(() => announceAccount({ ...signedIn, memberships: [] } as never, true));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ id: "this-computer" }));
  });

  it("goes back to it when someone from other organizations says not now", async () => {
    vi.spyOn(mockTauri, "list_libraries").mockResolvedValue(graceOpen);
    const signedIn = await mockTauri.account_sign_in();
    const memberships = [hope, { orgId: "o3", orgName: "Mercy Hall" }].map((o) => ({ ...o, role: "member" }));
    vi.spyOn(mockTauri, "account_status").mockResolvedValue({ ...signedIn, memberships } as never);
    vi.spyOn(mockTauri, "account_refresh").mockResolvedValue({ ...signedIn, memberships } as never);
    render(app(false, false));
    act(() => showTeamLibrary(memberships));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ id: "this-computer" }));
  });

  it("waits if a service or an edit starts while it's asking the server", async () => {
    await mockTauri.account_sign_in();
    let answer: (v: boolean) => void = () => undefined;
    const ask = vi.spyOn(mockTauri, "can_move_library").mockImplementation((() => new Promise<boolean>((r) => (answer = r))) as never);
    const { rerender } = render(app(false, false));
    act(() => showTeamLibrary([grace]));
    await waitFor(() => expect(ask).toHaveBeenCalled());
    rerender(app(true, false));
    await act(async () => answer(true));
    expect(screen.queryByText(/Use this computer's library/)).toBeNull();
    expect(open).not.toHaveBeenCalled();
    rerender(app(false, false));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    await act(async () => answer(false));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ id: "o1" }));

    // Signing out meanwhile calls it off.
    open.mockClear();
    act(() => showTeamLibrary([grace]));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(3));
    act(() => showTeamLibrary([]));
    await act(async () => answer(false));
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
    expect(await screen.findByText(/Now showing Hope Church's library/)).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't open/)).toBeNull();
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
