import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/account", async (orig) => ({
  ...(await orig<typeof import("@/lib/account")>()),
  accountStatus: vi.fn(async () => ({
    signedIn: true,
    userId: "u1",
    email: null,
    displayName: null,
    memberships: [{ orgId: "org1", orgName: "Grace Chapel", role: "set_leader" }],
    server: "",
    serverIsDefault: true,
  })),
}));

import { ServiceList } from "@/components/home/ServiceList";
import { desktopLibrary } from "@/library/desktop";
import { LibraryProvider } from "@/library/context";
import { webLibrary, type WebLibrary } from "@/library/web";
import { memoryPersist } from "@/library/web/persist";
import { RecordStore } from "@/library/web/store";
import { ConfirmProvider } from "@/lib/confirm";
import * as tauri from "@/lib/tauri";
import { ToastProvider } from "@/lib/toast";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function library(role = "owner"): Promise<WebLibrary> {
  const store = await RecordStore.open(memoryPersist());
  return webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined }, role);
}

function list(lib: WebLibrary, props: Partial<Parameters<typeof ServiceList>[0]> = {}) {
  return render(
    <LibraryProvider source={lib}>
      <ToastProvider>
        <ConfirmProvider>
          <ServiceList onOpen={vi.fn()} onCreate={vi.fn()} onCopy={vi.fn()} {...props} />
        </ConfirmProvider>
      </ToastProvider>
    </LibraryProvider>,
  );
}

describe("what a role may change, from the library on both apps", () => {
  it("on the desktop: an organization's library follows the role there", async () => {
    vi.spyOn(tauri, "listLibraries").mockResolvedValue([
      { id: "local", name: "This computer", kind: "computer", open: false },
      { id: "org1", name: "Grace Chapel", kind: "organization", open: true },
    ]);
    expect(await desktopLibrary.getPermissions()).toEqual({ editSongs: false, editServices: true });
  });

  it("on the desktop: this computer's own library allows everything", async () => {
    vi.spyOn(tauri, "listLibraries").mockResolvedValue([{ id: "local", name: "This computer", kind: "computer", open: true }]);
    expect(await desktopLibrary.getPermissions()).toEqual({ editSongs: true, editServices: true });
  });
});

describe("the services list", () => {
  it("offers New and Copy last service to a planner, and finds by song", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: "[Verse 1]\nAmazing grace" });
    for (const [name, date] of [["Sunday 1", "2026-11-01"], ["Sunday 2", "2026-11-08"], ["Sunday 3", null], ["Sunday 4", null]] as const) {
      const id = await lib.createSetlist(name, date);
      if (name === "Sunday 2") await lib.addSong(id, grace);
    }
    const copy = vi.fn();
    list(lib, { onCopy: copy });

    expect(await screen.findByTestId("new-service")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search services" }), { target: { value: "amazing" } });
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(screen.getByRole("listitem")).toHaveTextContent("Sunday 2");
    fireEvent.click(screen.getByRole("button", { name: /Copy last service/ }));
    expect(copy).toHaveBeenCalled();
  });

  it("is only to read for a member: no New, and no empty drafts", async () => {
    const lib = await library("member");
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: "[Verse 1]\nAmazing grace" });
    await lib.createSetlist("Draft");
    await lib.addSong(await lib.createSetlist("Sunday"), grace);
    list(lib);

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(screen.getByRole("listitem")).toHaveTextContent("Sunday");
    expect(screen.queryByTestId("new-service")).toBeNull();
    expect(screen.queryByRole("button", { name: /Copy last service/ })).toBeNull();
  });
});

describe("searching on the web", () => {
  it("doesn't count a near miss when a word matches as typed, nor cut words too short", async () => {
    const lib = await library();
    for (const title of ["Light of the World", "Mighty to Save", "Fires of Revival", "First Love"]) {
      await lib.createSong({ title, body_text: "" });
    }
    const titles = async (q: string) => (await lib.searchSongs(q)).map((s) => s.title);
    expect(await titles("light")).toEqual(["Light of the World"]);
    expect(await titles("fires")).toEqual(["Fires of Revival"]);
    expect(await titles("lihgt")).toEqual([]);
    // One letter wrong in a longer word, when nothing matches as typed.
    expect(await titles("ligjt")).toEqual(["Light of the World"]);
  });
});
