import { describe, expect, it } from "vitest";

import { downloadingHint, syncNote } from "@/lib/librarySync";
import type { LibrarySyncStatus } from "@/lib/tauri";

const s = (p: Partial<LibrarySyncStatus>): LibrarySyncStatus => ({ org_id: "o1", state: "ok", waiting: 0, message: null, downloading: false, ...p });

describe("the library sync note", () => {
  it("says nothing when all's well, or for this computer's own library", () => {
    expect(syncNote(s({}))).toBeNull();
    expect(syncNote(s({ state: "syncing", waiting: 2 }))).toBeNull();
    expect(syncNote(s({ org_id: null, state: "off" }))).toBeNull();
  });

  it("says the library's coming down, the first time only", () => {
    expect(syncNote(s({ state: "syncing", downloading: true }))?.text).toBe("Downloading this library…");
    expect(syncNote(s({ state: "syncing" }))).toBeNull();
  });

  it("blames the connection for an empty library only when it's offline", () => {
    expect(downloadingHint(s({ state: "syncing" }))).toMatch(/^Downloading/);
    expect(downloadingHint(s({ state: "offline" }))).toMatch(/connected/);
    expect(downloadingHint(s({ state: "error" }))).not.toMatch(/connected/);
  });

  it("counts what's waiting while offline, and shows what went wrong", () => {
    expect(syncNote(s({ state: "offline", waiting: 3 }))?.text).toBe("Offline · 3 changes waiting to go up");
    expect(syncNote(s({ state: "offline", waiting: 1 }))?.text).toBe("Offline · 1 change waiting to go up");
    expect(syncNote(s({ state: "ok", message: "Couldn't save a change: your role can't edit that in Grace." }))?.tone).toBe("warn");
    expect(syncNote(s({ state: "signed_out" }))?.text).toMatch(/sign in/);
  });
});
