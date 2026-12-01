import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LibraryView } from "@/components/library/LibraryView";
import { LibraryProvider } from "@/library/context";
import { webLibrary, type WebLibrary } from "@/library/web";
import { memoryPersist } from "@/library/web/persist";
import { RecordStore } from "@/library/web/store";
import { ConfirmProvider } from "@/lib/confirm";
import { ToastProvider } from "@/lib/toast";

afterEach(cleanup);

// Public-domain words only (AGENTS.md).
const CHORDPRO = `{title: Amazing Grace}
{artist: John Newton}
{key: G}
{start_of_verse: Verse 1}
[G]Amazing grace how [C]sweet the [G]sound
That saved a wretch like [D]me
{end_of_verse}
`;

async function library(): Promise<WebLibrary> {
  const store = await RecordStore.open(memoryPersist());
  return webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined });
}

describe("importing songs on the web", () => {
  it("reads a dropped ChordPro file and saves the song with its chords", async () => {
    const lib = await library();
    render(
      <LibraryProvider source={lib}>
        <ToastProvider>
          <ConfirmProvider>
            <LibraryView onOpenSong={() => undefined} />
          </ConfirmProvider>
        </ToastProvider>
      </LibraryProvider>,
    );
    await screen.findByText(/Your library is empty/);
    expect(screen.getAllByTestId("import-song-files").length).toBeGreaterThan(0);

    const file = new File([CHORDPRO], "amazing-grace.cho", { type: "text/plain" });
    await act(async () => {
      fireEvent.drop(screen.getByText(/Your library is empty/).closest("[class*=relative]")!, {
        dataTransfer: { files: [file], types: ["Files"] },
      });
    });
    fireEvent.click(await screen.findByTestId("import-confirm"));
    await waitFor(async () => expect(await lib.listSongs()).toHaveLength(1));
    const [song] = await lib.listSongs();
    expect(song!.title).toBe("Amazing Grace");
    expect(song!.author).toBe("John Newton");
    expect((await lib.getChart(song!.id))?.original_key).toBe("G");
    expect((await lib.listChartMeta())[song!.id]?.has_chords).toBe(true);
  });

  it("scrolls to the song it brought in and marks it, to check it over", async () => {
    const lib = await library();
    for (const title of ["Be Thou My Vision", "Crown Him with Many Crowns", "Holy, Holy, Holy"]) {
      await lib.createSong({ title, body_text: "[Verse 1]\nWords" });
    }
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute("data-song-id") ?? "");
    };
    render(
      <LibraryProvider source={lib}>
        <ToastProvider>
          <ConfirmProvider>
            <LibraryView onOpenSong={() => undefined} />
          </ConfirmProvider>
        </ToastProvider>
      </LibraryProvider>,
    );
    await screen.findByText("Holy, Holy, Holy");
    const file = new File([CHORDPRO], "amazing-grace.cho", { type: "text/plain" });
    await act(async () => {
      fireEvent.drop(screen.getByTestId("song-list").closest("[class*=relative]")!, {
        dataTransfer: { files: [file], types: ["Files"] },
      });
    });
    fireEvent.click(await screen.findByTestId("import-confirm"));
    const marked = await screen.findByText("Just imported");
    const row = marked.closest("li")!;
    expect(row).toHaveTextContent("Amazing Grace");
    await waitFor(() => expect(scrolled).toEqual([row.getAttribute("data-song-id")]));
  });

  it("hides importing from someone who can't add songs", async () => {
    const lib = await library();
    render(
      <LibraryProvider source={lib}>
        <ToastProvider>
          <ConfirmProvider>
            <LibraryView onOpenSong={() => undefined} canAddSongs={false} />
          </ConfirmProvider>
        </ToastProvider>
      </LibraryProvider>,
    );
    await screen.findByText(/Your library is empty/);
    expect(screen.queryByTestId("import-song-files")).toBeNull();
    expect(screen.queryByTestId("new-song")).toBeNull();
  });
});

describe("sorting the songs", () => {
  it("lists the newest first under Recently added", async () => {
    const lib = await library();
    await lib.createSong({ title: "Be Thou My Vision", body_text: "" });
    await new Promise((r) => setTimeout(r, 5));
    await lib.createSong({ title: "Abide with Me", body_text: "" });
    expect((await lib.listSongs("recently_added")).map((s) => s.title)).toEqual(["Abide with Me", "Be Thou My Vision"]);
  });
});

describe("the web library's chart import", () => {
  it("adds chords to a song already here, filling only the credits it lacks", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: "[Verse]\nAmazing grace", author: "J. Newton" });
    const summary = await lib.importCharts([
      {
        existing_song_id: id,
        song: null,
        chart_json: '{"key":"G","sections":[]}',
        original_key: "G",
        source_format: "chordpro",
        fill_metadata: { author: "John Newton", ccli: "22025", copyright: null },
        relabel: { body_text: "[Verse 1]\nAmazing grace", slide_order: null, previous_body: "[Verse]\nAmazing grace" },
      },
      { existing_song_id: null, song: { title: "Holy, Holy, Holy", body_text: "[Verse 1]\nHoly holy holy" }, chart_json: "{}", original_key: "D", source_format: "text" },
    ]);
    expect(summary).toMatchObject({ songs_created: 1, charts_attached: 1 });
    const grace = (await lib.getSong(id))!;
    expect(grace.author).toBe("J. Newton");
    expect(grace.ccli).toBe("22025");
    expect(grace.body_text).toBe("[Verse 1]\nAmazing grace");
    expect((await lib.getChart(summary.song_ids[1]!))?.original_key).toBe("D");
  });

  it("leaves words edited since the file was read", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: "[Verse]\nAmazing grace, edited" });
    await lib.importCharts([
      {
        existing_song_id: id,
        song: null,
        chart_json: "{}",
        original_key: null,
        source_format: "text",
        relabel: { body_text: "[Verse 1]\nAmazing grace", slide_order: null, previous_body: "[Verse]\nAmazing grace" },
      },
    ]);
    expect((await lib.getSong(id))!.body_text).toBe("[Verse]\nAmazing grace, edited");
  });

  it("writes nothing when one item names a song that's gone", async () => {
    const lib = await library();
    await expect(
      lib.importCharts([
        { existing_song_id: null, song: { title: "Holy, Holy, Holy", body_text: "" }, chart_json: "{}", original_key: null, source_format: null },
        { existing_song_id: "song_gone", song: null, chart_json: "{}", original_key: null, source_format: null },
      ]),
    ).rejects.toThrow();
    expect(await lib.listSongs()).toEqual([]);
  });

  it("stores none of an import when storing fails partway", async () => {
    const persist = memoryPersist();
    const store = await RecordStore.open(persist);
    const lib = webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined });
    persist.put = async () => {
      throw new Error("The browser's storage is full.");
    };
    await expect(
      lib.importCharts([
        { existing_song_id: null, song: { title: "Holy, Holy, Holy", body_text: "" }, chart_json: "{}", original_key: null, source_format: null },
        { existing_song_id: null, song: { title: "Amazing Grace", body_text: "" }, chart_json: "{}", original_key: null, source_format: null },
      ]),
    ).rejects.toThrow("full");
    expect(await lib.listSongs()).toEqual([]);
  });

  it("takes two files for one song one after the other", async () => {
    const lib = await library();
    const id = await lib.createSong({ title: "Amazing Grace", body_text: "[Verse]\nAmazing grace" });
    await lib.importCharts([
      { existing_song_id: id, song: null, chart_json: "{}", original_key: "G", source_format: "text", fill_metadata: { author: "John Newton", ccli: null, copyright: null } },
      { existing_song_id: id, song: null, chart_json: "{}", original_key: "A", source_format: "text", fill_metadata: { author: "Someone Else", ccli: "22025", copyright: null } },
    ]);
    const song = (await lib.getSong(id))!;
    expect([song.author, song.ccli]).toEqual(["John Newton", "22025"]);
    expect((await lib.getChart(id))?.original_key).toBe("A");
  });
});
