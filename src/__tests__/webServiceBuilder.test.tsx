import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LibraryProvider } from "@/library/context";
import { webLibrary, type WebLibrary } from "@/library/web";
import { memoryPersist } from "@/library/web/persist";
import { RecordStore } from "@/library/web/store";
import { ConfirmProvider } from "@/lib/confirm";
import { textSlides } from "@/lib/serviceItemContent";
import { ToastProvider } from "@/lib/toast";
import { putBack } from "@/components/setlists/ServiceBuilder";
import { ServicePage } from "@/web/pages/ServicePage";

// Public-domain hymns only (AGENTS.md).
const GRACE = "[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me";
const HOLY = "[Verse 1]\nHoly holy holy Lord God Almighty\nEarly in the morning our song shall rise to thee";

const realWidth = window.innerWidth;
function screenWidth(px: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: px });
}

beforeEach(() => screenWidth(375));
afterEach(() => {
  cleanup();
  screenWidth(realWidth);
});

/** An organization's library, as someone with `role` sees it. */
async function library(role = "owner"): Promise<WebLibrary> {
  const store = await RecordStore.open(memoryPersist());
  return webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined }, role);
}

async function open(lib: WebLibrary, id: string) {
  render(
    <LibraryProvider source={lib}>
      <ToastProvider>
        <ConfirmProvider>
          <ServicePage id={id} />
        </ConfirmProvider>
      </ToastProvider>
    </LibraryProvider>,
  );
  await screen.findByTestId("setlist-workspace");
  await settle();
}

/** Let what loads after the first render (the looks, the keys) arrive. */
async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const order = () => {
  const list = screen.queryByTestId("service-items");
  return list ? within(list).queryAllByRole("listitem").map((li) => li.textContent) : [];
};

/** A chart that says only its key, tempo and time, with one chord to move. */
const chartOf = (key: string, tempo: number) => ({
  chart_json: JSON.stringify({
    version: 1, key, tempo, time: "4/4",
    sections: [{ label: "Verse 1", stanzas: [[{ text: "Amazing grace", chords: [{ chord: key, pos: 0 }] }]] }],
  }),
  original_key: key, source_format: "chordpro", source_text: null,
});

describe("Fits next while planning", () => {
  it("offers what follows the last song, adds it in the key that suits, and moves on", async () => {
    const lib = await library();
    const first = await lib.createSong({ title: "First Song", body_text: GRACE });
    await lib.saveChart(first, chartOf("G", 72) as never);
    const near = await lib.createSong({ title: "Near Song", body_text: HOLY });
    await lib.saveChart(near, chartOf("F", 72) as never);
    await lib.createSong({ title: "No Chart", body_text: HOLY });
    // One that doesn't read right leaves the others be.
    const damaged = await lib.createSong({ title: "Damaged", body_text: HOLY });
    await lib.saveChart(damaged, { ...chartOf("B", 200), chart_json: '{"sections":[{}]}' } as never);
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, first);
    await open(lib, id);
    fireEvent.click(screen.getByTestId("add-to-service"));
    const fits = await screen.findByTestId("fits-next");
    expect(within(fits).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringContaining("Play in G (+2), same tempo, also 4/4"),
    ]);
    fireEvent.click(within(fits).getByRole("button", { name: "Add Near Song" }));
    // In the service's key for it, and gone from the list.
    await waitFor(async () => expect((await lib.getSetlist(id))?.items[1]).toMatchObject({ song_id: near, song_key: "G" }));
    await waitFor(() => expect(screen.queryByTestId("fits-next")).toBeNull());
    fireEvent.change(screen.getByRole("searchbox", { name: "Search songs" }), { target: { value: "grace" } });
    expect(screen.queryByTestId("fits-next")).toBeNull();
  });

  it("adds it in the key it was suggested in, not the one it's usually played in", async () => {
    const lib = await library();
    const first = await lib.createSong({ title: "First Song", body_text: GRACE });
    await lib.saveChart(first, chartOf("G", 72) as never);
    const same = await lib.createSong({ title: "Same Key Song", body_text: HOLY });
    await lib.saveChart(same, chartOf("G", 72) as never);
    const before = await lib.createSetlist("Last Sunday");
    await lib.setItemKey(before, await lib.addSong(before, same), "A");
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, first);
    await open(lib, id);
    fireEvent.click(screen.getByTestId("add-to-service"));
    const fits = await screen.findByTestId("fits-next");
    expect(fits.textContent).toContain("Same key");
    fireEvent.click(within(fits).getByRole("button", { name: "Add Same Key Song" }));
    await waitFor(async () => expect((await lib.getSetlist(id))?.items[1]).toMatchObject({ song_id: same, song_key: "G" }));
  });
});

describe("the web service page is the desktop's builder", () => {
  it("adds a song from the search on a phone", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await open(lib, id);

    expect(order()).toEqual([expect.stringContaining("Amazing Grace")]);
    fireEvent.click(screen.getByTestId("add-to-service"));
    const search = screen.getByRole("dialog", { name: "Add to service" });
    fireEvent.change(within(search).getByRole("searchbox", { name: "Search songs" }), { target: { value: "holy" } });
    const results = await within(search).findByTestId("song-results");
    // The "+" adds in one tap, and a double tap adds once.
    const plus = await within(results).findByRole("button", { name: "Add Holy, Holy, Holy" });
    fireEvent.click(plus);
    fireEvent.click(plus);
    await waitFor(async () => expect((await lib.getSetlist(id))?.items).toHaveLength(2));
    await settle();
    expect((await lib.getSetlist(id))?.items).toHaveLength(2);
    fireEvent.click(within(search).getByRole("button", { name: "Done" }));
    expect(order()).toEqual([expect.stringContaining("Amazing Grace"), expect.stringContaining("Holy, Holy, Holy")]);
  });

  it("puts a removed song back with Undo, in its place and key", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    const first = await lib.addSong(id, grace);
    await lib.addSong(id, holy);
    await lib.setItemKey(id, first, "G");
    await open(lib, id);

    const row = screen.getAllByRole("listitem")[0]!;
    fireEvent.click(within(row).getByRole("button", { name: "Remove from service" }));
    await waitFor(() => expect(order()).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(order()).toHaveLength(2));
    const items = (await lib.getSetlist(id))!.items;
    expect(items.map((i) => [i.song_id, i.song_key ?? null])).toEqual([
      [grace, "G"],
      [holy, null],
    ]);
  });

  it("shows the slides of every song", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await lib.addServiceItem(id, "text", { title: "Welcome", body: "Welcome\n\nNotices" });
    await open(lib, id);

    fireEvent.click(screen.getByRole("tab", { name: "Slides" }));
    await settle();
    const cards = screen.getAllByTestId("setlist-slide-card");
    expect(cards.map((c) => c.textContent)).toEqual([
      expect.stringContaining("Amazing grace"),
      expect.stringContaining("Welcome"),
      expect.stringContaining("Notices"),
    ]);
  });

  it("is only to read for someone who can't change services", async () => {
    const lib = await library("member");
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    const item = await lib.addSong(id, grace);
    await lib.setItemKey(id, item, "G");
    await open(lib, id);

    expect(screen.queryByTestId("service-name")).toBeNull();
    expect(screen.getByRole("heading", { name: "Sunday" })).toBeInTheDocument();
    expect(screen.queryByTestId("add-to-service")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove from service" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Move / })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Slides" }));
    await settle();
    expect(screen.getAllByTestId("setlist-slide-card")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Edit slide text", hidden: true })).toBeNull();
    expect(screen.getByRole("button", { name: "Open song" })).toBeInTheDocument();
  });

  it("has three panels on a big screen", async () => {
    screenWidth(1400);
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await open(lib, id);

    expect(screen.getByTestId("service-items")).toBeInTheDocument();
    expect(screen.getAllByTestId("setlist-slide-card")).toHaveLength(1);
    expect(screen.getByRole("searchbox", { name: "Search songs" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Slides" })).toBeNull();
  });

  it("keeps the song pressed marked while the page moves to it, until the person scrolls", async () => {
    screenWidth(1200);
    const lib = await library();
    const id = await lib.createSetlist("Sunday");
    for (const title of ["First Song", "Last Song"]) await lib.addSong(id, await lib.createSong({ title, body_text: GRACE }));
    await open(lib, id);
    const items = (await lib.getSetlist(id))!.items;
    const row = (n: number) => document.querySelector<HTMLElement>(`[data-rail-item-id="${items[n]!.id}"]`)!;
    const marked = () => [0, 1].filter((n) => row(n).querySelector(".bg-primary"));
    fireEvent.click(within(row(0)).getByTitle("First Song"));
    // Nothing has a height here, so where the page is always says the last song.
    const page = document.getElementById(`setlist-song-${items[0]!.id}`)!.closest(".overflow-y-auto")!;
    await new Promise((r) => setTimeout(r, 750));
    fireEvent.scroll(page);
    expect(marked()).toEqual([0]);
    fireEvent.wheel(page);
    fireEvent.scroll(page);
    expect(marked()).toEqual([1]);
  });

  it("picks several slides with Cmd-click, deletes them together, and Cmd+Z puts them back", async () => {
    screenWidth(1400);
    const lib = await library();
    const four = await lib.createSong({ title: "Four", body_text: "[Verse 1]\nOne\n\nTwo\n\nThree\n\nFour" });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, four);
    await open(lib, id);

    const words = () => screen.getAllByTestId("setlist-slide-card").map((c) => c.textContent?.replace(/^verse 1/i, ""));
    const pick = (i: number, mods: object = {}) =>
      fireEvent.click(within(screen.getAllByTestId("setlist-slide-card")[i]!).getByRole("button", { name: /slide \d+ of \d+/ }), { detail: 1, ...mods });
    expect(words()).toEqual(["One", "Two", "Three", "Four"]);
    pick(0);
    pick(2, { metaKey: true });
    expect(screen.getAllByTestId("setlist-slide-card").filter((c) => c.querySelector('[aria-pressed="true"]'))).toHaveLength(2);
    fireEvent.keyDown(document.body, { key: "Delete" });
    await waitFor(() => expect(words()).toEqual(["Two", "Four"]));
    expect(await screen.findByText("Deleted 2 slides from Four.")).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    await waitFor(() => expect(words()).toEqual(["One", "Two", "Three", "Four"]));
    // Back as the library has it: no longer an edit for this service.
    await waitFor(() => expect(screen.queryByText("Edited for this service")).toBeNull());
    await waitFor(async () => expect((await lib.getSetlist(id))!.items[0]!.slides_override).toBeNull(), { timeout: 3000 });
  });

  it("extends a Shift-click from the last slide clicked, keeping the ones picked", async () => {
    screenWidth(1400);
    const lib = await library();
    const five = await lib.createSong({ title: "Five", body_text: "[Verse 1]\nOne\n\nTwo\n\nThree\n\nFour\n\nFive" });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, five);
    await open(lib, id);

    const cards = () => screen.getAllByTestId("setlist-slide-card");
    const pick = (i: number, mods: object = {}) =>
      fireEvent.click(within(cards()[i]!).getByRole("button", { name: /slide \d+ of \d+/ }), { detail: 1, ...mods });
    const ringed = () => cards().map((c, i) => (c.querySelector('[aria-pressed="true"]') ? i : -1)).filter((i) => i >= 0);
    pick(0);
    pick(2, { metaKey: true });
    pick(4, { shiftKey: true });
    expect(ringed()).toEqual([0, 2, 3, 4]);
  });

  it("moves a keyboard user's focus with the highlight, and a menu open takes Delete", async () => {
    screenWidth(1400);
    const lib = await library();
    const three = await lib.createSong({ title: "Three", body_text: "[Verse 1]\nOne\n\nTwo\n\nThree" });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, three);
    await open(lib, id);

    const cards = () => screen.getAllByTestId("setlist-slide-card");
    const button = (i: number) => within(cards()[i]!).getByRole("button", { name: /slide \d+ of \d+/ });
    fireEvent.click(button(0), { detail: 1 });
    button(0).focus();
    fireEvent.keyDown(button(0), { key: "ArrowRight" });
    await waitFor(() => expect(document.activeElement).toBe(button(1)));
    // Right-click another slide: Delete closes that menu, and deletes nothing.
    fireEvent.contextMenu(cards()[2]!, { clientX: 20, clientY: 20 });
    fireEvent.keyDown(document.body, { key: "Delete" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(cards()).toHaveLength(3);
  });

  it("picks with Shift and an arrow, and Cmd+Z waits while a dialog asks", async () => {
    screenWidth(1400);
    const lib = await library();
    const three = await lib.createSong({ title: "Three", body_text: "[Verse 1]\nOne\n\nTwo\n\nThree" });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, three);
    await open(lib, id);

    const cards = () => screen.getAllByTestId("setlist-slide-card");
    const ringed = () => cards().map((c, i) => (c.querySelector('[aria-pressed="true"]') ? i : -1)).filter((i) => i >= 0);
    fireEvent.click(within(cards()[0]!).getByRole("button", { name: /slide \d+ of \d+/ }), { detail: 1 });
    fireEvent.keyDown(document.body, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(document.body, { key: "ArrowRight", shiftKey: true });
    await waitFor(() => expect(ringed()).toEqual([0, 1, 2]));
    // Back one: the last slide leaves the pick.
    fireEvent.keyDown(document.body, { key: "ArrowLeft", shiftKey: true });
    await waitFor(() => expect(ringed()).toEqual([0, 1]));
    fireEvent.keyDown(document.body, { key: "Delete" });
    await waitFor(() => expect(cards()).toHaveLength(1));
    // A dialog on screen: Cmd+Z leaves the page alone.
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    document.body.appendChild(dialog);
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    await settle();
    expect(cards()).toHaveLength(1);
    dialog.remove();
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    await waitFor(() => expect(cards()).toHaveLength(3));
  });

  it("keeps a keyboard user's place when their slide is deleted", async () => {
    screenWidth(1400);
    const lib = await library();
    const three = await lib.createSong({ title: "Three", body_text: "[Verse 1]\nOne\n\nTwo\n\nThree" });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, three);
    await open(lib, id);

    const cards = () => screen.getAllByTestId("setlist-slide-card");
    const button = (i: number) => within(cards()[i]!).getByRole("button", { name: /slide \d+ of \d+/ });
    fireEvent.click(button(1), { detail: 1 });
    button(1).focus();
    fireEvent.contextMenu(cards()[1]!, { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole("menuitem", { name: /^Delete/ }));
    await waitFor(() => expect(cards()).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(button(1)));
    expect(cards()[1]!.textContent).toContain("Three");
  });

  it("duplicates a group, and the copies stay picked for the next action", async () => {
    screenWidth(1400);
    const lib = await library();
    const three = await lib.createSong({ title: "Three", body_text: "[Verse 1]\nOne\n\nTwo\n\nThree" });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, three);
    await open(lib, id);

    const cards = () => screen.getAllByTestId("setlist-slide-card");
    const words = () => cards().map((c) => c.textContent?.replace(/^verse 1/i, ""));
    const pick = (i: number, mods: object = {}) =>
      fireEvent.click(within(cards()[i]!).getByRole("button", { name: /slide \d+ of \d+/ }), { detail: 1, ...mods });
    pick(0);
    pick(2, { metaKey: true });
    fireEvent.contextMenu(cards()[0]!, { clientX: 20, clientY: 20 });
    // Only what acts on the whole group.
    expect(screen.queryByRole("menuitem", { name: /Edit text/ })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate 2 slides" }));
    await waitFor(() => expect(words()).toEqual(["One", "One", "Two", "Three", "Three"]));
    const ringed = () => cards().map((c, i) => (c.querySelector('[aria-pressed="true"]') ? i : -1)).filter((i) => i >= 0);
    await waitFor(() => expect(ringed()).toEqual([1, 4]));
    fireEvent.keyDown(document.body, { key: "Delete" });
    await waitFor(() => expect(words()).toEqual(["One", "Two", "Three"]));
  });

  it("moves the selected slide with Option and an arrow", async () => {
    screenWidth(1400);
    const lib = await library();
    const three = await lib.createSong({ title: "Three", body_text: "[Verse 1]\nOne\n\nTwo\n\nThree" });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, three);
    await open(lib, id);

    const words = () => screen.getAllByTestId("setlist-slide-card").map((c) => c.textContent?.replace(/^verse 1/i, ""));
    fireEvent.click(within(screen.getAllByTestId("setlist-slide-card")[0]!).getByRole("button", { name: /slide \d+ of \d+/ }), { detail: 1 });
    fireEvent.keyDown(document.body, { key: "ArrowRight", altKey: true });
    await waitFor(() => expect(words()).toEqual(["Two", "One", "Three"]));
    expect(await screen.findByText("Slide moved to 2 of 3.")).toBeInTheDocument();
  });

  it("takes back a slide move, then an outline move, newest first, with Cmd+Z", async () => {
    screenWidth(1400);
    const lib = await library();
    const three = await lib.createSong({ title: "Three", body_text: "[Verse 1]\nOne\n\nTwo\n\nThree" });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, three);
    await lib.addSong(id, holy);
    await open(lib, id);
    const songs = async () => (await lib.getSetlist(id))!.items.map((i) => i.song_id);

    const rows = within(screen.getByTestId("service-items")).getAllByRole("listitem");
    fireEvent.contextMenu(rows[0]!, { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Move down" }));
    await waitFor(async () => expect(await songs()).toEqual([holy, three]));

    const words = () =>
      screen.getAllByTestId("setlist-slide-card").map((c) => c.textContent?.replace(/^verse 1/i, "")).filter((w) => ["One", "Two", "Three"].includes(w ?? ""));
    const first = screen.getAllByTestId("setlist-slide-card").find((c) => c.textContent?.endsWith("One"))!;
    fireEvent.click(within(first).getByRole("button", { name: /slide \d+ of \d+/ }), { detail: 1 });
    fireEvent.keyDown(document.body, { key: "ArrowRight", altKey: true });
    await waitFor(() => expect(words()).toEqual(["Two", "One", "Three"]));

    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    await waitFor(() => expect(words()).toEqual(["One", "Two", "Three"]));
    expect(await songs()).toEqual([holy, three]);
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    await waitFor(async () => expect(await songs()).toEqual([three, holy]));
  });

  it("takes back a key change and an added song with Cmd+Z", async () => {
    screenWidth(1400);
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    const item = await lib.addSong(id, grace);
    await lib.setItemKey(id, item, "G");
    await open(lib, id);
    const key = async () => (await lib.getSetlist(id))!.items[0]!.song_key;

    fireEvent.click(screen.getAllByTestId("service-key")[0]!);
    fireEvent.click(await screen.findByTestId("key-option-A"));
    await waitFor(async () => expect(await key()).toBe("A"));
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    await waitFor(async () => expect(await key()).toBe("G"));
  });

  it("moves an outline item from its right-click menu", async () => {
    screenWidth(1400);
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await lib.addSong(id, holy);
    await open(lib, id);

    const rows = within(screen.getByTestId("service-items")).getAllByRole("listitem");
    fireEvent.contextMenu(rows[0]!, { clientX: 20, clientY: 20 });
    expect(screen.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move down" }));
    await waitFor(async () => expect((await lib.getSetlist(id))!.items.map((i) => i.song_id)).toEqual([holy, grace]));
  });

  it("offers the item's menu on its header, where the outline is hidden", async () => {
    screenWidth(1024);
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await lib.addSong(id, holy);
    await open(lib, id);

    fireEvent.contextMenu(screen.getByRole("heading", { name: "Amazing Grace" }), { clientX: 20, clientY: 20 });
    expect(screen.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move down" }));
    await waitFor(async () => expect((await lib.getSetlist(id))!.items.map((i) => i.song_id)).toEqual([holy, grace]));
  });

  it("takes every Undo away with the page, however many items were removed", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await lib.addSong(id, holy);
    let close = () => undefined as void;
    function Page() {
      const [shown, setShown] = useState(true);
      close = () => setShown(false);
      return shown ? <ServicePage id={id} /> : null;
    }
    render(
      <LibraryProvider source={lib}>
        <ToastProvider>
          <ConfirmProvider>
            <Page />
          </ConfirmProvider>
        </ToastProvider>
      </LibraryProvider>,
    );
    await screen.findByTestId("setlist-workspace");
    await settle();

    for (const left of [1, 0]) {
      fireEvent.click(within(screen.getAllByRole("listitem")[0]!).getByRole("button", { name: "Remove from service" }));
      await waitFor(() => expect(order()).toHaveLength(left));
    }
    // Each removal keeps its own Undo, and none outlives the page.
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(2);
    act(() => close());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("takes a slide delete's Undo away with the page", async () => {
    screenWidth(1400);
    const lib = await library();
    const two = await lib.createSong({ title: "Two", body_text: "[Verse 1]\nOne\n\nTwo" });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, two);
    let close = () => undefined as void;
    function Page() {
      const [shown, setShown] = useState(true);
      close = () => setShown(false);
      return shown ? <ServicePage id={id} /> : null;
    }
    render(
      <LibraryProvider source={lib}>
        <ToastProvider>
          <ConfirmProvider>
            <Page />
          </ConfirmProvider>
        </ToastProvider>
      </LibraryProvider>,
    );
    await screen.findByTestId("setlist-workspace");
    await settle();
    fireEvent.click(within(screen.getAllByTestId("setlist-slide-card")[0]!).getByRole("button", { name: /slide \d+ of \d+/ }), { detail: 1 });
    fireEvent.keyDown(document.body, { key: "Delete" });
    expect(await screen.findByRole("button", { name: "Undo" })).toBeInTheDocument();
    act(() => close());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("puts a removed item back between the neighbours still there", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await lib.addSong(id, holy);
    await lib.addServiceItem(id, "text", { title: "Welcome", body: "Welcome" });
    await open(lib, id);

    // Remove the first, then the second, then undo the first.
    fireEvent.click(within(screen.getAllByRole("listitem")[0]!).getByRole("button", { name: "Remove from service" }));
    await waitFor(() => expect(order()).toHaveLength(2));
    const firstUndo = (await screen.findAllByRole("button", { name: "Undo" }))[0]!;
    fireEvent.click(within(screen.getAllByRole("listitem")[0]!).getByRole("button", { name: "Remove from service" }));
    await waitFor(() => expect(order()).toHaveLength(1));
    fireEvent.click(firstUndo);
    await waitFor(() => expect(order()).toHaveLength(2));
    expect(order()).toEqual([expect.stringContaining("Amazing Grace"), expect.stringContaining("Welcome")]);
  });

  it("puts a removed text slide back with its words", async () => {
    const lib = await library();
    const id = await lib.createSetlist("Sunday");
    const text = await lib.addServiceItem(id, "text", { title: "Welcome", body: "" });
    await lib.setItemSlides(id, text, textSlides(["Coffee after the service"]));
    await open(lib, id);

    fireEvent.click(screen.getByRole("button", { name: "Remove from service" }));
    await waitFor(() => expect(order()).toHaveLength(0));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(order()).toHaveLength(1));
    const [item] = (await lib.getSetlist(id))!.items;
    expect(item!.content).toContain("Welcome");
    expect(item!.slides_override).toContain("Coffee after the service");
  });

  it("puts back a slide edit made just before removing the song", async () => {
    screenWidth(1400);
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await open(lib, id);

    fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove from service" })[0]!);
    await waitFor(() => expect(order()).toHaveLength(0));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await lib.getSetlist(id))!.items[0]?.slides_override).toBeTruthy());
    expect(JSON.parse((await lib.getSetlist(id))!.items[0]!.slides_override!)).toHaveLength(2);
  });

  it("doesn't let a passage's placeholder be edited before its verses come", async () => {
    screenWidth(1400);
    const lib = await library();
    const id = await lib.createSetlist("Sunday");
    await lib.addServiceItem(id, "scripture", { reference: "Psalm 23" });
    await open(lib, id);

    expect(screen.getByTestId("setlist-slide-card")).toHaveTextContent("The slides computer fills in the verses.");
    expect(screen.queryByRole("button", { name: "Add slide" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit slide text", hidden: true })).toBeNull();
  });

  it("corrects a passage's reference in place", async () => {
    screenWidth(1400);
    const lib = await library();
    const id = await lib.createSetlist("Sunday");
    await lib.addServiceItem(id, "scripture", { reference: "Psalm 23" });
    await open(lib, id);

    const box = screen.getByRole("textbox", { name: "Bible reference" });
    fireEvent.change(box, { target: { value: "Psalm 2x" } });
    fireEvent.blur(box);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect((await lib.getSetlist(id))!.items[0]!.content).toContain("Psalm 23");
    fireEvent.change(box, { target: { value: "ps 121" } });
    fireEvent.blur(box);
    await waitFor(async () => expect((await lib.getSetlist(id))!.items[0]!.content).toContain("Psalm 121"));
  });

  it("sings a song in a typed order for this service only", async () => {
    screenWidth(1400);
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await open(lib, id);

    fireEvent.click(screen.getByRole("button", { name: "Verse order" }));
    const pieces = () => within(screen.getByTestId("arrangement-order-pills")).getAllByRole("button").map((b) => b.title);
    expect(screen.getByTestId("arrangement-order-pills")).toHaveTextContent("verse 1");
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    const box = screen.getByRole("textbox", { name: "Verse order" });
    expect(box).toHaveValue("V");
    fireEvent.change(box, { target: { value: "Verse 1, Chorus" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Not in the words: Chorus");
    fireEvent.change(box, { target: { value: "Verse 1, Verse 1, V1" } });
    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    await waitFor(() => expect(screen.getAllByTestId("setlist-slide-card")).toHaveLength(3));
    expect(pieces()).toEqual(["Take out verse 1", "Take out verse 1", "Take out verse 1"]);
    fireEvent.click(screen.getAllByTitle("Take out verse 1")[0]!);
    await waitFor(() => expect(screen.getAllByTestId("setlist-slide-card")).toHaveLength(2));
    await waitFor(async () => expect(JSON.parse((await lib.getSetlist(id))!.items[0]!.slides_override ?? "[]")).toHaveLength(2));
    expect((await lib.getSong(grace))!.slide_order ?? null).toBeNull();
  });

  it("doesn't offer to change the library to someone who can't edit songs", async () => {
    screenWidth(1400);
    const lib = await library("set_leader");
    const id = await lib.createSetlist("Sunday");
    await lib.addServiceItem(id, "text", { title: "Welcome", body: "Welcome" });
    await open(lib, id);

    expect(screen.getByTestId("setlist-slide-card")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save to library/ })).toBeNull();
  });

  it("changes nothing for a reader on a big screen, even from the keyboard", async () => {
    screenWidth(1400);
    const lib = await library("member");
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    const before = JSON.stringify(await lib.getSetlist(id));
    await open(lib, id);

    expect(screen.queryByRole("searchbox", { name: "Search songs" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove from service" })).toBeNull();
    const card = screen.getByTestId("setlist-slide-card");
    fireEvent.click(card);
    fireEvent.keyDown(window, { key: "Enter" });
    fireEvent.keyDown(window, { key: "Delete" });
    fireEvent.keyDown(window, { key: "Backspace" });
    await settle();
    expect(JSON.stringify(await lib.getSetlist(id))).toBe(before);
    expect(screen.getAllByTestId("setlist-slide-card")).toHaveLength(1);
  });
});

describe("adding from the search", () => {
  it("takes two clicks on a row, so a double click adds a song once", async () => {
    screenWidth(1400);
    const lib = await library();
    await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    await open(lib, id);

    fireEvent.change(screen.getByRole("searchbox", { name: "Search songs" }), { target: { value: "holy" } });
    const results = await screen.findByTestId("song-results");
    await waitFor(() => expect(within(results).getAllByRole("button")).toHaveLength(2));
    // The row: a double click adds once.
    const row = () => within(screen.getByTestId("song-results")).getAllByRole("button")[0]!;
    // `detail`: a mouse click's count (a key's click has none).
    fireEvent.click(row(), { detail: 1 });
    await settle();
    expect((await lib.getSetlist(id))!.items).toHaveLength(0);
    fireEvent.click(row(), { detail: 1 });
    await waitFor(async () => expect((await lib.getSetlist(id))!.items).toHaveLength(1));
    await settle();
    expect((await lib.getSetlist(id))!.items).toHaveLength(1);
  });

  it("adds at once with Enter, and ↓ gets there from the search", async () => {
    screenWidth(1400);
    const lib = await library();
    await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    await open(lib, id);

    const box = screen.getByRole("searchbox", { name: "Search songs" });
    fireEvent.change(box, { target: { value: "holy" } });
    const results = await screen.findByTestId("song-results");
    await waitFor(() => expect(within(results).getAllByRole("button")).toHaveLength(2));
    const row = within(results).getAllByRole("button")[0]!;
    row.getClientRects = () => [{}] as unknown as DOMRectList;
    box.getClientRects = () => [{}] as unknown as DOMRectList;
    box.focus();
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(document.activeElement).toBe(row);
    // Enter on a button is a click with no count.
    fireEvent.click(row, { detail: 0 });
    await waitFor(async () => expect((await lib.getSetlist(id))!.items).toHaveLength(1));
  });

  it("offers a typed passage from the Bible, and no text slide while searching", async () => {
    screenWidth(1400);
    const lib = await library();
    const id = await lib.createSetlist("Sunday");
    await open(lib, id);

    fireEvent.change(screen.getByRole("searchbox", { name: "Search songs" }), { target: { value: "jn 3:16" } });
    expect(screen.queryByTestId("new-text-slide")).toBeNull(); // still searching
    expect(screen.getByTestId("find-in-bible")).toHaveTextContent("Find John 3:16 in the Bible");
    fireEvent.click(screen.getByTestId("find-in-bible"));
    expect(screen.getByDisplayValue("John 3:16")).toBe(document.activeElement);
    await waitFor(() => expect(screen.getByTestId("new-text-slide")).toBeTruthy());
  });

  it("offers a song already in the service again, or takes it out", async () => {
    screenWidth(1400);
    const lib = await library();
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    const first = await lib.addSong(id, holy);
    await open(lib, id);
    const songs = async () => (await lib.getSetlist(id))!.items.map((i) => i.id);
    const row = () => within(screen.getByTestId("song-results")).getByRole("button", { name: /Holy/ });

    fireEvent.change(screen.getByRole("searchbox", { name: "Search songs" }), { target: { value: "holy" } });
    await waitFor(() => expect(row()).toHaveAttribute("aria-expanded", "false"));
    // One click opens it; the rest of a double click doesn't close it, or add.
    fireEvent.click(row(), { detail: 1 });
    fireEvent.click(row(), { detail: 2 });
    expect(await songs()).toEqual([first]);
    fireEvent.click(screen.getByRole("button", { name: "Add again" }), { detail: 1 });
    await waitFor(async () => expect(await songs()).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Add again" })).toBeNull();

    // In twice: which one goes is chosen in the service itself.
    const inService = () => within(screen.getByTestId("service-items")).getAllByRole("button", { name: "Remove from service" });
    const inResults = () => within(screen.getByTestId("song-results")).queryByRole("button", { name: "Remove from service" });
    await waitFor(() => expect(inService()).toHaveLength(2));
    fireEvent.click(row(), { detail: 1 });
    expect(screen.getByRole("button", { name: "Add again" })).toBeInTheDocument();
    expect(inResults()).toBeNull();
    fireEvent.click(inService()[1]!);
    await waitFor(async () => expect(await songs()).toEqual([first]));

    // In once: taken out from here, and Undo brings it back.
    await waitFor(() => expect(inResults()).toBeInTheDocument());
    await settle();
    fireEvent.click(inResults()!, { detail: 1 });
    await waitFor(async () => expect(await songs()).toEqual([]));
    fireEvent.click((await screen.findAllByRole("button", { name: "Undo" })).at(-1)!);
    await waitFor(async () => expect(await songs()).toHaveLength(1));
  });

  it("opens a song already in the service with Enter, on Add again", async () => {
    screenWidth(1400);
    const lib = await library();
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, holy);
    await open(lib, id);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search songs" }), { target: { value: "holy" } });
    const results = await screen.findByTestId("song-results");
    fireEvent.click(await within(results).findByRole("button", { name: /Holy/ }), { detail: 0 });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add again" }));
    fireEvent.click(document.activeElement!, { detail: 0 });
    await waitFor(async () => expect((await lib.getSetlist(id))!.items).toHaveLength(2));
    expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Search songs" }));
  });

  it("goes back to the service from a phone's Add list with Done", async () => {
    screenWidth(375);
    const lib = await library();
    await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const id = await lib.createSetlist("Sunday");
    await open(lib, id);
    fireEvent.click(screen.getByTestId("add-to-service"));
    const sheet = screen.getByRole("dialog", { name: "Add to service" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Add to service" })).toBeNull();
  });
});

describe("a band member in a service", () => {
  it("taps a song to read its chords, in the service's key", async () => {
    const lib = await library("member");
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    const item = await lib.addSong(id, grace);
    await lib.setItemKey(id, item, "A");
    await open(lib, id);

    fireEvent.click(within(screen.getByTestId("service-items")).getByRole("button", { name: /Amazing Grace/ }));
    await waitFor(() => expect(window.location.hash).toContain(`#/songs/${grace}`));
    expect(window.location.hash).toContain("key=A");
  });
});

describe("a planner on a phone", () => {
  it("opens a song's chords, with its slides under Slides", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await open(lib, id);

    fireEvent.click(within(screen.getByTestId("service-items")).getByRole("button", { name: /^(?!Remove|Move).*Amazing Grace/ }));
    await waitFor(() => expect(window.location.hash).toContain(`#/songs/${grace}`));
    fireEvent.click(screen.getByRole("tab", { name: "Slides" }));
    await settle();
    expect(screen.getAllByTestId("setlist-slide-card")).toHaveLength(1);
  });
});

describe("keys on the running order", () => {
  it("leaves Enter and Delete on a button there to the button, not the selected slide", async () => {
    screenWidth(1400);
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const id = await lib.createSetlist("Sunday");
    await lib.addSong(id, grace);
    await open(lib, id);

    fireEvent.click(screen.getByTestId("setlist-slide-card"));
    const remove = within(screen.getByTestId("service-items")).getByRole("button", { name: "Remove from service" });
    remove.focus();
    fireEvent.keyDown(remove, { key: "Enter", code: "Enter" });
    fireEvent.keyDown(remove, { key: "Delete", code: "Delete" });
    await settle();
    expect(document.querySelector("textarea")).toBeNull();
    expect(screen.getAllByTestId("setlist-slide-card")).toHaveLength(1);
  });
});

describe("where Undo puts an item back", () => {
  it("goes after the nearest earlier neighbour still there", () => {
    expect(putBack(["a", "b", "c"], "b", ["a", "c", "B"], "B")).toEqual(["a", "B", "c"]);
    expect(putBack(["a", "b", "c", "d"], "c", ["a", "d", "C"], "C")).toEqual(["a", "C", "d"]);
  });
  it("goes before the nearest later one when nothing before it is left", () => {
    expect(putBack(["a", "b", "c"], "a", ["c", "A"], "A")).toEqual(["A", "c"]);
  });
  it("keeps what was added since", () => {
    expect(putBack(["a", "b"], "b", ["a", "x", "B"], "B")).toEqual(["a", "B", "x"]);
  });
  it("goes where it was when nothing around it is left", () => {
    expect(putBack(["a", "b", "c"], "b", ["x", "B"], "B")).toEqual(["x", "B"]);
  });
});
