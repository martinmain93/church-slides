import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
const GRACE = "[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me";
const CHART = JSON.stringify({ key: "G", lines: [] });

async function setup(): Promise<{ lib: WebLibrary; store: RecordStore; song: string }> {
  const store = await RecordStore.open(memoryPersist());
  const lib = webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined });
  const song = await lib.createSong({ title: "Amazing Grace", body_text: GRACE });
  await lib.saveChart(song, { chart_json: CHART, original_key: "G" } as never);
  // Three services the desktop logged: twice in A, once in the chart's G.
  let n = 0;
  for (const key of ["A", "G", "A"]) {
    n += 1;
    await store.write("service", `service_${n}`, { setlist_id: "sl", started_at: n * 1_000, songs: [song], keys: { [song]: key } });
  }
  return { lib, store, song };
}

describe("song keys on the web", () => {
  it("learns the usual key from services, and a new service starts in it", async () => {
    const { lib, song } = await setup();
    expect((await lib.listUsualKeys())[song]).toBe("A");
    const k = await lib.getSongKeys(song);
    expect(k.written_key).toBe("G");
    expect(k.played.map((p) => [p.key, p.count])).toEqual([["A", 2], ["G", 1]]);

    const sl = await lib.createSetlist("Sunday");
    await lib.addSong(sl, song);
    expect((await lib.getSetlist(sl))!.items[0]!.song_key).toBe("A");
  });

  it("keeps a song's keys that work when its words are edited", async () => {
    const { lib, song } = await setup();
    await lib.setSongKeyRange(song, "G – B");
    await expect(lib.setSongKeyRange(song, "high")).rejects.toThrow("isn't a key range");
    const opened = (await lib.getSong(song))!;
    await lib.updateSong(song, { ...opened, body_text: `${GRACE}\nI once was lost` }, opened);
    expect((await lib.getSongKeys(song)).key_range).toBe("G-B");
  });

  it("shows where a song's been played in its editor, and sets its keys that work there", async () => {
    const { lib, song } = await setup();
    render(
      <LibraryProvider source={lib}>
        <ToastProvider>
          <ConfirmProvider>
            <SongEditor songId={song} onClose={vi.fn()} />
          </ConfirmProvider>
        </ToastProvider>
      </LibraryProvider>,
    );
    await screen.findByTestId("song-editor");
    await act(async () => undefined);
    expect(await screen.findByTestId("played-in")).toHaveTextContent("Played in A ×2 · G ×1");

    fireEvent.click(screen.getByTestId("key-range"));
    fireEvent.click(screen.getByTestId("key-option-G"));
    fireEvent.click(screen.getByTestId("key-option-Bb"));
    await waitFor(async () => expect((await lib.getSongKeys(song)).key_range).toBe("G-Bb"));
    expect(screen.getByTestId("key-range")).toHaveTextContent("Keys that work G–Bb");
  });
});
