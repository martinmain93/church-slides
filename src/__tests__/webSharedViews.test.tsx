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
    fireEvent.click(screen.getByRole("button", { name: "Larger text" }));
    fireEvent.click(screen.getByTestId("toggle-chords"));
    expect(screen.getByTestId("song-words")).not.toHaveTextContent(/\bG\b/);
    expect(JSON.parse(localStorage.getItem("church-slides.web.chart-prefs")!)).toMatchObject({ scale: 1.1, showChords: false });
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
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    });
    expect(await screen.findByRole("textbox", { name: "Invite link" })).toHaveValue("https://example.test/join/abc");
    expect(calls).toEqual(["GET /orgs/o1/members", "POST /orgs/o1/invites"]);
  });
});
