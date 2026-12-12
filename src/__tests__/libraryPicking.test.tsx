import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LibraryView } from "@/components/library/LibraryView";
import { LibraryProvider } from "@/library/context";
import { webLibrary, type WebLibrary } from "@/library/web";
import { memoryPersist } from "@/library/web/persist";
import { RecordStore } from "@/library/web/store";
import { ConfirmProvider } from "@/lib/confirm";
import { serviceDateName, nextServiceDate } from "@/lib/setlistName";
import { ToastProvider } from "@/lib/toast";

// Public-domain hymns only (AGENTS.md).
const GRACE = "[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me";
const HOLY = "[Verse 1]\nHoly holy holy Lord God Almighty\nEarly in the morning our song shall rise to thee";

afterEach(cleanup);

async function library(role = "owner"): Promise<WebLibrary> {
  const store = await RecordStore.open(memoryPersist());
  return webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined }, role);
}

function show(lib: WebLibrary, onOpenSong = vi.fn()) {
  render(
    <LibraryProvider source={lib}>
      <ToastProvider>
        <ConfirmProvider>
          <LibraryView onOpenSong={onOpenSong} />
        </ConfirmProvider>
      </ToastProvider>
    </LibraryProvider>,
  );
  return onOpenSong;
}

const row = (title: string) =>
  within(screen.getByTestId("song-list"))
    .getAllByRole("listitem")
    .find((li) => li.textContent?.includes(title))!;

describe("picking songs in the library", () => {
  it("adds the picked songs to a coming service together", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const sunday = await lib.createSetlist(serviceDateName(nextServiceDate(new Date())));
    const opened = show(lib);
    await screen.findByTestId("song-list");

    fireEvent.click(within(row("Amazing Grace")).getByRole("button"), { metaKey: true });
    fireEvent.click(within(row("Holy, Holy, Holy")).getByRole("button"), { metaKey: true });
    expect(opened).not.toHaveBeenCalled();
    const bar = screen.getByTestId("picked-songs");
    expect(bar).toHaveTextContent("2 songs");
    fireEvent.click(within(bar).getByRole("button", { name: "Add to service" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Add 2 songs to / }));
    await waitFor(async () => expect((await lib.getSetlist(sunday))!.items.map((i) => i.song_id).sort()).toEqual([grace, holy].sort()));
    expect(screen.queryByTestId("picked-songs")).toBeNull();
  });

  it("adds only what the service hasn't got, says so, and a group's menu speaks for them all", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const holy = await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    const sunday = await lib.createSetlist(serviceDateName(nextServiceDate(new Date())));
    await lib.addSong(sunday, grace);
    show(lib);
    await screen.findByTestId("song-list");

    fireEvent.click(within(row("Amazing Grace")).getByRole("button"), { metaKey: true });
    fireEvent.click(within(row("Holy, Holy, Holy")).getByRole("button"), { metaKey: true });
    fireEvent.contextMenu(row("Amazing Grace"), { clientX: 20, clientY: 20 });
    // Open is for one song.
    expect(screen.queryByRole("menuitem", { name: "Open" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Add 2 songs to / }));
    await waitFor(async () => expect((await lib.getSetlist(sunday))!.items.map((i) => i.song_id)).toEqual([grace, holy]));
    expect(await screen.findByText(/One was already in it\./)).toBeInTheDocument();
  });

  it("picks from the keyboard with Shift and an arrow", async () => {
    const lib = await library();
    await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    show(lib);
    await screen.findByTestId("song-list");

    const first = within(row("Amazing Grace")).getByRole("button");
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown", shiftKey: true });
    expect(screen.getByTestId("picked-songs")).toHaveTextContent("2 songs");
    expect(document.activeElement).toBe(within(row("Holy, Holy, Holy")).getByRole("button"));
  });

  it("opens a song on a plain click, and offers Open and Delete on a right click", async () => {
    const lib = await library();
    const grace = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const opened = show(lib);
    await screen.findByTestId("song-list");

    fireEvent.contextMenu(row("Amazing Grace"), { clientX: 10, clientY: 10 });
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Open", "Delete"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));
    expect(opened).toHaveBeenCalledWith(grace);
  });

  it("offers nothing to change to someone who only reads", async () => {
    const lib = await library("member");
    await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    const opened = show(lib);
    await screen.findByTestId("song-list");

    fireEvent.click(within(row("Amazing Grace")).getByRole("button"), { metaKey: true });
    expect(screen.queryByTestId("picked-songs")).toBeNull();
    expect(opened).toHaveBeenCalled();
    fireEvent.contextMenu(row("Amazing Grace"), { clientX: 10, clientY: 10 });
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Open"]);
  });

  it("starts a Shift-click range afresh once the picked songs are cleared", async () => {
    const lib = await library();
    await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
    await lib.createSong({ title: "Be Thou My Vision", body_text: GRACE });
    await lib.createSong({ title: "Holy, Holy, Holy", body_text: HOLY });
    show(lib);
    await screen.findByTestId("song-list");

    fireEvent.click(within(row("Amazing Grace")).getByRole("button"), { metaKey: true });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("picked-songs")).toBeNull());
    // No anchor left: the range is just the song clicked, not from the top.
    fireEvent.click(within(row("Holy, Holy, Holy")).getByRole("button"), { shiftKey: true });
    expect(screen.getByTestId("picked-songs")).toHaveTextContent("1 song");
  });
});
