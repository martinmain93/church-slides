import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SongEditor } from "@/components/library/SongEditor";
import { LibraryProvider } from "@/library/context";
import { webLibrary, type WebLibrary } from "@/library/web";
import { memoryPersist } from "@/library/web/persist";
import { RecordStore } from "@/library/web/store";
import { ConfirmProvider } from "@/lib/confirm";
import { ToastProvider } from "@/lib/toast";

afterEach(cleanup);

// Public-domain words only (AGENTS.md).
const LONG = "[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me\nI once was lost but now am found";
const TWO = "[Verse 1]\nAmazing grace how sweet the sound\n\nThat saved a wretch like me\n";

async function library(): Promise<WebLibrary> {
  const store = await RecordStore.open(memoryPersist());
  return webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined });
}

/** The desktop's editor on the web's library, with no slides computer behind it. */
async function open(lib: WebLibrary, id: string | null, onCreated = vi.fn()) {
  render(
    <LibraryProvider source={lib}>
      <ToastProvider>
        <ConfirmProvider>
          <SongEditor songId={id} onClose={vi.fn()} onCreated={onCreated} />
        </ConfirmProvider>
      </ToastProvider>
    </LibraryProvider>,
  );
  await screen.findByTestId("song-editor");
  await act(async () => undefined);
}

const cards = () => screen.getAllByTestId("preview-slide");
/** Autosave waits a second after the last change. */
const SAVED = { timeout: 3000 };

describe("the song editor on the web", () => {
  it("shows a song as slides, and puts a split back with Undo", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: LONG });
    await open(lib, id);

    expect(cards()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Split slide in two" }));
    expect(cards()).toHaveLength(2);
    fireEvent.click(screen.getByTestId("undo-suggestion-btn"));
    expect(cards()).toHaveLength(1);
  });

  it("saves words edited as text", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: LONG });
    await open(lib, id);

    fireEvent.click(screen.getByTestId("toggle-raw-text"));
    fireEvent.change(screen.getAllByTestId("song-body")[0]!, { target: { value: TWO } });
    fireEvent.click(screen.getByTestId("toggle-raw-text"));
    expect(cards()).toHaveLength(2);
    await waitFor(async () => expect((await lib.getSong(id))!.body_text).toBe(TWO), SAVED);
  });

  it("puts a chord over a word and keeps it with the song", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: TWO });
    await open(lib, id);

    fireEvent.click(screen.getByTestId("toggle-chords"));
    fireEvent.click(screen.getAllByTestId("chord-word-btn")[0]!);
    fireEvent.click(within(screen.getByTestId("chord-picker-popover")).getByTestId("chord-quick-G"));
    await waitFor(async () => expect((await lib.getChart(id))?.chart_json).toContain('"G"'), SAVED);
    expect(Object.keys(await lib.listChartKeys())).toEqual([id]);
  });

  it("keeps the key and tempo, and drops the chart when they're cleared", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: TWO });
    await open(lib, id);

    fireEvent.click(screen.getByTestId("toggle-chords"));
    fireEvent.change(screen.getByTestId("chart-tempo"), { target: { value: "72" } });
    await waitFor(async () => expect((await lib.listChartMeta())[id]?.tempo).toBe(72), SAVED);
    fireEvent.change(screen.getByTestId("chart-tempo"), { target: { value: "" } });
    await waitFor(async () => expect(await lib.getChart(id)).toBeNull(), SAVED);
  });

  it("makes a new song on its first save", async () => {
    const lib = await library();
    const created = vi.fn();
    await open(lib, null, created);

    fireEvent.change(screen.getByTestId("song-title"), { target: { value: "Holy, Holy, Holy" } });
    await waitFor(() => expect(created).toHaveBeenCalled(), SAVED);
    const [id] = created.mock.calls[0]! as [string];
    expect((await lib.getSong(id))!.title).toBe("Holy, Holy, Holy");
  });

  it("has nothing that needs the slides computer", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: TWO });
    await open(lib, id);

    expect(screen.queryByTestId("voice-chart-btn")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    expect(screen.queryByRole("menuitem", { name: /Earlier words/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: /Delete song/ })).toBeInTheDocument();
  });

  it("saves an edit made just before leaving", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: LONG });
    await open(lib, id);

    fireEvent.change(screen.getByTestId("song-title"), { target: { value: "Amazing Grace (Hymn)" } });
    cleanup();
    await waitFor(async () => expect((await lib.getSong(id))!.title).toBe("Amazing Grace (Hymn)"));
  });

  it("keeps another device's change to a field not edited here", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: LONG, author: "Unknown" });
    await open(lib, id);

    fireEvent.change(screen.getByTestId("song-title"), { target: { value: "Amazing Grace!" } });
    await waitFor(async () => expect((await lib.getSong(id))!.title).toBe("Amazing Grace!"), SAVED);
    // Meanwhile the slides computer corrects the author.
    await lib.store.write("song", id, { ...lib.store.get("song", id)!, author: "John Newton" });
    fireEvent.change(screen.getByTestId("song-title"), { target: { value: "Amazing Grace" } });
    await waitFor(async () => expect((await lib.getSong(id))!.title).toBe("Amazing Grace"), SAVED);
    expect((await lib.getSong(id))!.author).toBe("John Newton");
    // …and the editor shows theirs, so a later edit can't put the old one back.
    expect(screen.getByTestId("song-author")).toHaveValue("John Newton");
  });

  it("takes another device's words with their chords", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: TWO });
    await open(lib, id);

    const words = "[Verse 1]\nAmazing grace how sweet the sound";
    await lib.store.write("song", id, {
      ...lib.store.get("song", id)!,
      body_text: words,
      chart: { chart_json: '{"key":"A","sections":[]}', original_key: "A", source_format: "editor", updated_at: 1 },
    });
    fireEvent.change(screen.getByTestId("song-title"), { target: { value: "Amazing Grace!" } });
    await waitFor(() => expect(cards()).toHaveLength(1), SAVED);
    expect((await lib.getSong(id))!.body_text).toBe(words);
    expect((await lib.getChart(id))?.original_key).toBe("A");
  });

  it("leaves to the list when a new song is left before its first save", async () => {
    const lib = await library();
    const created = vi.fn();
    await open(lib, null, created);

    fireEvent.change(screen.getByTestId("song-title"), { target: { value: "Holy, Holy, Holy" } });
    cleanup();
    await waitFor(async () => expect(await lib.listSongs()).toHaveLength(1));
    expect(created).not.toHaveBeenCalled();
  });

  it("saves a chord change again after its save failed", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: TWO });
    const save = lib.saveChart.bind(lib);
    let fail = true;
    lib.saveChart = async (...a) => {
      if (fail) {
        fail = false;
        throw new Error("Couldn't save.");
      }
      return save(...a);
    };
    await open(lib, id);

    fireEvent.click(screen.getByTestId("toggle-chords"));
    fireEvent.change(screen.getByTestId("chart-tempo"), { target: { value: "72" } });
    await screen.findByText("Save failed", undefined, SAVED);
    fireEvent.change(screen.getByTestId("song-title"), { target: { value: "Amazing Grace!" } });
    await waitFor(async () => expect((await lib.listChartMeta())[id]?.tempo).toBe(72), SAVED);
  });

  it("saves an edit made while the last one was saving", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: LONG });
    // A slow connection: the first save waits until let go.
    let release: () => void = () => undefined;
    const update = lib.updateSong.bind(lib);
    let calls = 0;
    lib.updateSong = async (...a) => {
      calls += 1;
      if (calls === 1) await new Promise<void>((r) => (release = r));
      return update(...a);
    };
    await open(lib, id);

    fireEvent.change(screen.getByTestId("song-title"), { target: { value: "First" } });
    await waitFor(() => expect(calls).toBe(1), SAVED);
    fireEvent.change(screen.getByTestId("song-title"), { target: { value: "Second" } });
    release();
    await waitFor(async () => expect((await lib.getSong(id))!.title).toBe("Second"), SAVED);
  });
});
