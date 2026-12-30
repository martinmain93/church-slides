import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformProvider } from "@/components/platform";
import { OrganizationTeam } from "@/components/settings/OrganizationTeam";
import { orgApi, type ApiCall } from "@/lib/account/orgApi";
import { LibraryProvider } from "@/library/context";
import { webLibrary, type WebLibrary } from "@/library/web";
import { memoryPersist } from "@/library/web/persist";
import { RecordStore } from "@/library/web/store";
import { ConfirmProvider } from "@/lib/confirm";
import { ToastProvider } from "@/lib/toast";
import { ServicePage } from "@/web/pages/ServicePage";
import { SongPage } from "@/web/pages/SongPage";
import { SongsPage } from "@/web/pages/SongsPage";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// Public-domain words only (AGENTS.md).
const GRACE = "[Verse 1]\nAmazing grace how sweet the sound";
const CHART = JSON.stringify({
  version: 1,
  key: "G",
  sections: [{ label: "Verse 1", stanzas: [[{ text: "Amazing grace how sweet the sound", chords: [{ pos: 0, chord: "G" }] }]] }],
});

async function library(): Promise<WebLibrary> {
  const store = await RecordStore.open(memoryPersist());
  return webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined });
}

function wrap(lib: WebLibrary, ui: React.ReactElement) {
  return render(
    <LibraryProvider source={lib}>
      <ToastProvider>
        <ConfirmProvider>{ui}</ConfirmProvider>
      </ToastProvider>
    </LibraryProvider>,
  );
}

describe("the web song page is the band screen's chart", () => {
  it("shows chords in the service's key, and a capo's shapes", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    await lib.saveChart(id, { chart_json: CHART, original_key: "G" });
    wrap(lib, <SongPage id={id} playKey="A" back="#/songs" />);

    const words = await screen.findByTestId("song-words");
    expect(words).toHaveTextContent("A");
    expect(words).not.toHaveTextContent(/\bG\b/);
    // A guitarist puts a capo on 2: they read G shapes.
    fireEvent.click(screen.getByTestId("key-button"));
    fireEvent.click(screen.getByRole("button", { name: "Capo 2" }));
    expect(screen.getByTestId("song-words")).toHaveTextContent("G");
    expect(screen.getByTestId("key-button")).toHaveTextContent("capo 2: G shapes");
  });

  it("keeps this device's text size and chords switch", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    await lib.saveChart(id, { chart_json: CHART, original_key: "G" });
    wrap(lib, <SongPage id={id} playKey={null} back="#/songs" />);

    await screen.findByTestId("song-words");
    // As on the band screen: behind "Aa".
    fireEvent.click(screen.getByRole("button", { name: "Display settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Larger text" }));
    fireEvent.click(screen.getByTestId("toggle-chords"));
    expect(screen.getByTestId("song-words")).not.toHaveTextContent(/\bG\b/);
    expect(JSON.parse(localStorage.getItem("church-slides.web.chart-prefs")!)).toMatchObject({ scale: 1.1, showChords: false });
  });
});

describe("practising a service", () => {
  async function service() {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE, ccli: "22025" });
    await lib.saveChart(grace, { chart_json: CHART, original_key: "G" });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: "[Verse 1]\nHoly holy holy" });
    const id = await lib.createSetlist("Sunday");
    const first = await lib.addSong(id, grace);
    await lib.setItemKey(id, first, "A");
    await lib.addServiceItem(id, "text", { title: "Welcome", body: "Welcome" });
    const second = await lib.addSong(id, holy);
    return { lib, id, grace, holy, first, second };
  }

  it("is the band chart: the service's songs only, in its keys, with the order and credits", async () => {
    const { lib, id, grace, first } = await service();
    wrap(lib, <SongPage id={grace} playKey={null} back="#/services" from={id} itemId={first} />);

    const words = await screen.findByTestId("song-words");
    expect(words).toHaveTextContent("A");
    expect(screen.getAllByTestId("palette-song").map((b) => b.textContent)).toEqual([
      expect.stringContaining("Amazing Grace"),
      expect.stringContaining("Holy, Holy, Holy"),
    ]);
    expect(screen.getByTestId("song-facts")).toHaveTextContent("CCLI 22025");
    expect(screen.getByTestId("song-facts")).toHaveTextContent(/Verse order: verse 1/i);
  });

  it("moves to the next song, and tries another key just for you", async () => {
    const { lib, id, grace, first, holy, second } = await service();
    wrap(lib, <SongPage id={grace} playKey={null} back="#/services" from={id} itemId={first} />);
    await screen.findByTestId("song-words");

    fireEvent.click(screen.getByTestId("key-button"));
    expect(screen.getByTestId("key-menu")).toHaveTextContent("just for you");
    fireEvent.click(screen.getAllByTestId("key-choice").find((b) => b.textContent?.startsWith("C"))!);
    expect(screen.getByTestId("song-words")).toHaveTextContent("C");
    expect((await lib.getSetlist(id))!.items[0]!.song_key).toBe("A");

    fireEvent.click(screen.getByTestId("next-song"));
    await waitFor(() => expect(window.location.hash).toContain(`#/songs/${holy}`));
    expect(window.location.hash).toContain(`item=${second}`);
  });

  it("swipes to the next song, and stays put when there's none before", async () => {
    const { lib, id, grace, first, second } = await service();
    wrap(lib, <SongPage id={grace} playKey={null} back="#/services" from={id} itemId={first} />);
    const chart = (await screen.findByTestId("song-words")).closest("main")!;
    const swipe = (from: number, to: number) => {
      fireEvent.touchStart(chart, { touches: [{ clientX: from, clientY: 300, target: chart }] });
      fireEvent.touchEnd(chart, { touches: [], changedTouches: [{ clientX: to, clientY: 300 }] });
    };
    swipe(200, 350);
    expect(window.location.hash).not.toContain(`item=${second}`);
    swipe(350, 200);
    await waitFor(() => expect(window.location.hash).toContain(`item=${second}`));
  });

  it("offers to follow the service when it's live", async () => {
    const { lib, id, grace, first } = await service();
    wrap(lib, <SongPage id={grace} playKey={null} back="#/services" from={id} itemId={first} live={<a href="#/live">Follow</a>} />);
    expect(await screen.findByRole("link", { name: "Follow" })).toHaveAttribute("href", "#/live");
  });
});

describe("an item's own look", () => {
  it("is the presenting computer's for now: no Style on the web", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1400 });
    const lib = await library();
    const song = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, song);
    wrap(lib, <ServicePage id={id} />);

    await screen.findByTestId("setlist-slide-card");
    expect(screen.queryByRole("button", { name: "Style" })).toBeNull();
  });

  it("is chosen with the shared look editor where it's offered", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1400 });
    const lib = await library();
    const song = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, song);
    wrap(
      lib,
      <PlatformProvider platform={{ itemLooks: true }}>
        <ServicePage id={id} />
      </PlatformProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Style" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Black on white/ }));
    await waitFor(async () => expect((await lib.getSetlist(id))!.items[0]!.look).toContain('"theme":"light"'));
  });
});

describe("the team, the same on every client", () => {
  it("lists the members and makes an invite through the client's own server calls", async () => {
    const calls: string[] = [];
    const api: ApiCall = async <T,>(method: string, path: string) => {
      calls.push(`${method} ${path}`);
      // One failed request mustn't take adding by email away.
      if (path.endsWith("/pending-members") && calls.filter((c) => c.endsWith("/pending-members")).length === 1) throw new Error("Timed out.");
      if (path.endsWith("/pending-members")) return { pending: [{ id: "p1", email: "new@example.org", role: "member", createdAt: 0, expiresAt: 1 }] } as T;
      if (method === "GET") {
        return { members: [{ userId: "u1", displayName: "Pat", role: "owner", joinedAt: 0 }] } as T;
      }
      return { url: "https://example.test/join/abc" } as T;
    };
    render(
      <ToastProvider>
        <ConfirmProvider>
          <OrganizationTeam api={orgApi(api)} membership={{ orgId: "o1", orgName: "Grace Chapel", role: "owner" }} myUserId="u1" onLeft={vi.fn()} />
        </ConfirmProvider>
      </ToastProvider>,
    );
    expect(await screen.findByText("Pat")).toBeInTheDocument();
    expect(await screen.findByRole("textbox", { name: "Email to add" })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Invite with a link" }));
    });
    expect(await screen.findByRole("textbox", { name: "Invite link" })).toHaveValue("https://example.test/join/abc");
    expect(calls).toEqual(["GET /orgs/o1/members", "GET /orgs/o1/pending-members", "POST /orgs/o1/invites"]);
    // Asked again on coming back.
    fireEvent.focus(window);
    expect(await screen.findByText(/new@example\.org/)).toBeInTheDocument();
  });
});

describe("a service deleted while it's open", () => {
  it("says so instead of staying editable", async () => {
    // Change notices, as sync (or Ask) delivers them.
    const listeners = new Set<() => void>();
    const store = await RecordStore.open(memoryPersist());
    const lib = webLibrary(store, { changedHere: () => listeners.forEach((l) => l()), onChange: (l) => (listeners.add(l), () => listeners.delete(l)) });
    const id = await lib.createSetlist("Sunday");
    wrap(lib, <ServicePage id={id} />);
    expect(await screen.findByDisplayValue("Sunday")).toBeInTheDocument();
    await lib.deleteSetlist(id);
    expect(await screen.findByText("This service was deleted.")).toBeInTheDocument();
  });
});

describe("an empty song list on the web", () => {
  it("tells only the owner how to bring in the slides computer's songs", async () => {
    wrap(await library(), <SongsPage canAdd owner />);
    expect(await screen.findByText(/Use this computer's songs/)).toBeInTheDocument();
    cleanup();
    wrap(await library(), <SongsPage canAdd owner={false} />);
    expect(await screen.findByText("No songs yet. Import song files here.")).toBeInTheDocument();
    cleanup();
    wrap(await library(), <SongsPage canAdd={false} owner={false} />);
    expect(await screen.findByText("No songs yet.")).toBeInTheDocument();
  });
});
