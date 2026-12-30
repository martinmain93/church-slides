import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BandSong } from "@/lib/band/protocol";
import { BandChartView } from "@/components/band/BandChartView";
import { NotMemberError, SignedOutError, type BrowserSession } from "@/lib/account/browserSignIn";
import { memberLiveSocketUrl } from "@/lib/band/memberSignIn";
import { LibraryProvider } from "@/library/context";
import { webLibrary, type WebLibrary } from "@/library/web";
import { memoryPersist } from "@/library/web/persist";
import { RecordStore } from "@/library/web/store";
import { ConfirmProvider } from "@/lib/confirm";
import { ToastProvider } from "@/lib/toast";
import { backToPractice, LiveNowBar, useOrgLive } from "@/web/live";
import { SongPage } from "@/web/pages/SongPage";
import { returnAfterSignIn } from "@/web/session";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  sessionStorage.clear();
  localStorage.clear();
  window.location.hash = "";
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

/** The chords shown over the words, in order. */
const chords = () => [...screen.getByTestId("song-words").querySelectorAll("[data-testid=chord-line] .font-bold")].map((c) => c.textContent);

/** A session whose server calls are `api`. */
const fakeSession = (api: (method: string, path: string) => Promise<unknown>) =>
  ({ server: "https://api.example.test", api }) as unknown as BrowserSession;

describe("the band chart", () => {
  it("gives a leader 'All songs' even before the first song", () => {
    const onAllSongs = vi.fn();
    render(<BandChartView songs={[]} songIdx={-1} slideIdx={0} prefsKey="t" strip={{ onGo: vi.fn(), onAllSongs }} />);
    fireEvent.click(screen.getByTestId("all-songs"));
    expect(onAllSongs).toHaveBeenCalled();
  });

  it("doesn't change song on a swipe while the service is live", () => {
    const onGo = vi.fn();
    const songs = ["a", "b"].map((itemId) => ({ itemId, songId: itemId, title: itemId, slides: [], chart: null, transpose: 0 }) as unknown as BandSong);
    const { container } = render(<BandChartView songs={songs} songIdx={0} slideIdx={0} prefsKey="t" strip={{ onGo }} />);
    const chart = container.querySelector("main")!;
    fireEvent.touchStart(chart, { touches: [{ clientX: 350, clientY: 300, target: chart }] });
    fireEvent.touchEnd(chart, { touches: [], changedTouches: [{ clientX: 200, clientY: 300 }] });
    expect(onGo).not.toHaveBeenCalled();
  });
});

describe("practising on the web", () => {
  it("opens the song in the address when its item has left the service", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: "[Verse 1]\nHoly holy holy" });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await lib.addSong(id, holy);
    wrap(lib, <SongPage id={holy} playKey={null} back="#/services" from={id} itemId="item_gone" />);
    expect(await screen.findByText("Holy, Holy, Holy", { selector: ".font-semibold" })).toBeInTheDocument();
  });

  it("opens a song taken out of the service on its own, not another song", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: "[Verse 1]\nHoly holy holy" });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    wrap(lib, <SongPage id={holy} playKey={null} back="#/services" from={id} itemId="item_gone" />);
    await vi.waitFor(() => expect(window.location.hash).toBe(`#/songs/${holy}`));
    expect(screen.queryByText("Amazing Grace", { selector: ".font-semibold" })).toBeNull();
  });

  it("says so when the service was deleted", async () => {
    const lib = await library();
    wrap(lib, <SongPage id="song_x" playKey={null} back="#/services" from="setlist_gone" itemId={null} />);
    expect(await screen.findByText("This service was deleted.")).toBeInTheDocument();
  });

  it("shows a song on its own in the key it was opened in, with no 'Last song'", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    await lib.saveChart(grace, { chart_json: CHART, original_key: "G" });
    wrap(lib, <SongPage id={grace} playKey="A" back="#/songs" />);
    await screen.findByTestId("song-words");
    expect(chords()).toEqual(["A"]);
    expect(screen.queryByText("Last song")).toBeNull();
  });

  it("names the service's key, and a key tried is yours alone", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    await lib.saveChart(grace, { chart_json: CHART, original_key: "G" });
    const id = await lib.createSetlist("Sunday");
    const item = await lib.addSong(id, grace);
    await lib.setItemKey(id, item, "A");
    wrap(lib, <SongPage id={grace} playKey={null} back="#/services" from={id} itemId={item} />);
    await screen.findByTestId("song-words");
    expect(screen.getByTestId("song-facts")).toHaveTextContent("In A for this service (written in G)");
    expect(chords()).toEqual(["A"]);

    fireEvent.click(screen.getByTestId("key-button"));
    expect(screen.getByTestId("key-menu")).toHaveTextContent("try another, just for you");
    fireEvent.click(screen.getAllByTestId("key-choice").find((b) => b.textContent === "C")!);
    expect(chords()).toEqual(["C"]);
    fireEvent.click(screen.getByTestId("key-button"));
    expect(screen.getByTestId("key-menu")).toHaveTextContent(/just for you/);
    expect((await lib.getSetlist(id))!.items[0]!.song_key).toBe("A");
  });

  it("uses the key kept with the chart when the chart has none", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    await lib.saveChart(grace, { chart_json: CHART.replace('"key":"G",', ""), original_key: "G" });
    wrap(lib, <SongPage id={grace} playKey="A" back="#/songs" />);
    await screen.findByTestId("song-words");
    expect(screen.getByTestId("key-button")).toHaveTextContent("A");
    expect(chords()).toEqual(["A"]);
  });
});

describe("following live from the web", () => {
  it("asks whether the service is live only where it's shown, and stops when closed", async () => {
    vi.useFakeTimers();
    const api = vi.fn(async () => ({ hostConnected: true, devices: 1 }));
    const session = fakeSession(api);
    const off = renderHook(({ on }) => useOrgLive(session, "org1", on), { initialProps: { on: false } });
    expect(api).not.toHaveBeenCalled();
    off.rerender({ on: true });
    await act(async () => undefined);
    expect(api).toHaveBeenCalledWith("GET", "/orgs/org1/live", undefined);
    // an older server says nothing of practice: no Listen button
    expect(off.result.current).toEqual({ live: true, practice: false });
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(api).toHaveBeenCalledTimes(2);
    off.unmount();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("goes back to the song Follow was tapped on, never off the app", () => {
    window.location.hash = "#/songs/song_a?from=s&item=i";
    render(<LiveNowBar />);
    fireEvent.click(screen.getByTestId("follow-live"));
    window.location.hash = "#/live";
    backToPractice();
    expect(window.location.hash).toBe("#/songs/song_a?from=s&item=i");

    sessionStorage.setItem("church-slides.web.live-return", "https://elsewhere.example/");
    backToPractice();
    expect(window.location.hash).toBe("#/services");
  });

  it("says a removed or signed-out member can't follow, rather than retrying", async () => {
    for (const err of [new SignedOutError("signed out"), new NotMemberError("not a member")]) {
      const session = fakeSession(() => Promise.reject(err));
      await expect(memberLiveSocketUrl(session, "org1")).rejects.toMatchObject({ removed: true });
    }
    const offline = fakeSession(() => Promise.reject(new Error("offline")));
    await expect(memberLiveSocketUrl(offline, "org1")).rejects.not.toHaveProperty("removed");
  });

  it("comes back to the page asked for after signing in", () => {
    sessionStorage.setItem("church-slides.web.after-sign-in", "#/live");
    returnAfterSignIn();
    expect(window.location.hash).toBe("#/live");
    expect(sessionStorage.getItem("church-slides.web.after-sign-in")).toBeNull();
  });
});
