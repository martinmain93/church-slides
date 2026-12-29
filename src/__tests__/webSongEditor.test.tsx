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

const editAsText = () => {
  fireEvent.click(screen.getByRole("button", { name: "More options" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Edit as text" }));
};

describe("the song editor on the web", () => {
  it("shows a change made elsewhere (Ask, another device) while it's open", async () => {
    const store = await RecordStore.open(memoryPersist());
    const listeners = new Set<() => void>();
    const lib = webLibrary(store, { changedHere: () => undefined, onChange: (l) => (listeners.add(l), () => listeners.delete(l)) });
    const id = await lib.createSong({ title: "Amazing Grace", body_text: LONG });
    await open(lib, id);
    expect(cards()).toHaveLength(1);

    await lib.updateSong(id, { title: "Amazing Grace", body_text: TWO });
    await act(async () => listeners.forEach((l) => l()));
    await waitFor(() => expect(cards()).toHaveLength(2));
  });

  it("keeps an edit not saved yet over a change made elsewhere", async () => {
    const store = await RecordStore.open(memoryPersist());
    const listeners = new Set<() => void>();
    const lib = webLibrary(store, { changedHere: () => undefined, onChange: (l) => (listeners.add(l), () => listeners.delete(l)) });
    const id = await lib.createSong({ title: "Amazing Grace", body_text: LONG });
    await open(lib, id);
    fireEvent.change(screen.getByTestId("song-title"), { target: { value: "Amazing Grace (mine)" } });

    await lib.updateSong(id, { title: "Amazing Grace (theirs)", body_text: LONG });
    await act(async () => listeners.forEach((l) => l()));
    await new Promise((r) => setTimeout(r, 120));
    expect(screen.getByTestId("song-title")).toHaveValue("Amazing Grace (mine)");
  });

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

    editAsText();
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
    const palette = within(screen.getByTestId("chord-picker-popover"));
    // A song with no key offers numbers until a key is chosen.
    fireEvent.click(palette.getByRole("button", { name: "Pick a key" }));
    fireEvent.click(palette.getByRole("button", { name: "G" }));
    fireEvent.click(palette.getByTestId("chord-quick-G"));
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

  it("splits pasted lyrics into slides, with a chorus and a bridge", async () => {
    const lib = await library();
    await open(lib, null);
    const lyrics = [
      "Morning light across the water",
      "Calls the boats in from the bay",
      "Every lantern on the harbour",
      "Burns until the break of day",
      "",
      "We will sing until the morning",
      "We will sing the whole night through",
      "",
      "Evening wind along the headland",
      "Turns the grasses toward the sea",
      "Every window on the hillside",
      "Keeps a little light for me",
      "",
      "We will sing until the morning",
      "We will sing the whole night through",
      "",
      "Hold the light and do not fear",
      "Dawn is nearer than it seems",
      "",
      "We will sing until the morning",
      "We will sing the whole night through",
    ].join("\n");
    fireEvent.paste(screen.getByTestId("song-editor"), {
      clipboardData: { getData: () => lyrics },
    });
    expect(screen.getAllByTestId("preview-slide").length).toBeGreaterThan(4);
    const order = screen.getByTestId("arrangement-order-pills").textContent ?? "";
    expect(order).toContain("verse 1");
    expect(order).toContain("verse 2");
    expect(order.match(/chorus/g)).toHaveLength(3);
    expect(order).toContain("bridge");
  });

  it("keeps a short paste as one slide", async () => {
    const lib = await library();
    await open(lib, null);
    fireEvent.paste(screen.getByTestId("add-first-slide-btn"), {
      clipboardData: { getData: () => "Morning light across the water\nCalls the boats in from the bay" },
    });
    expect(cards()).toHaveLength(1);
    expect(screen.getByTestId("mini-slide-words").textContent).toContain("Morning light across the water");
    expect(screen.queryByText("Chorus")).toBeNull();
  });

  it("leaves a paste into a song that already has several slides", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: TWO });
    await open(lib, id);
    editAsText();
    const box = screen.getByTestId("song-body") as HTMLTextAreaElement;
    box.setSelectionRange(box.value.length, box.value.length);
    const extra = ["We will sing until the morning", "We will sing the whole night through", "", "Hold the light"].join("\n");
    fireEvent.paste(box, { clipboardData: { getData: () => extra } });
    expect(box.value).toBe(TWO);
  });

  it("keeps the words already on the only slide when a song is pasted there", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Harbour", body_text: "Amazing grace how sweet the sound" });
    await open(lib, id);
    fireEvent.doubleClick(screen.getByRole("button", { name: "Select slide" }));
    const box = screen.getByPlaceholderText("New slide lyrics…") as HTMLTextAreaElement;
    box.setSelectionRange(box.value.length, box.value.length);
    const lyrics = [
      "Morning light across the water",
      "Calls the boats in from the bay",
      "Every lantern on the harbour",
      "Burns until the break of day",
      "",
      "We will sing until the morning",
      "We will sing the whole night through",
    ].join("\n");
    fireEvent.paste(box, { clipboardData: { getData: () => lyrics } });
    const raw = () => screen.getByLabelText("Raw song text").textContent ?? "";
    expect(raw()).toContain("Amazing grace how sweet the sound\nMorning light");
    expect(cards().length).toBeGreaterThan(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Select slide" })[0]!);
    expect(raw()).toContain("Amazing grace how sweet the sound");
    expect(raw()).not.toContain("New slide lyrics");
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
