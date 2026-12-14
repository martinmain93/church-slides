/**
 * The desktop app's library: its own database, through Tauri. Each method is
 * the command the app already uses, so going through `LibrarySource` changes
 * nothing about how the desktop behaves. Each is looked up when it's called,
 * so a test that replaces a command (`vi.spyOn(tauri, …)`) reaches it here.
 */

import { ALL_PERMISSIONS, rolePermissions } from "@/core/roles";
import { accountStatus } from "@/lib/account";
import { LIBRARY_CHANGED_EVENT } from "@/lib/assistantConnect";
import { isInTauri } from "@/lib/invoke";
import * as tauri from "@/lib/tauri";
import { DEFAULT_LOOK, parseLook } from "@/lib/look";
import { requestSidecar } from "@/lib/sidecarClient";
import type { LibrarySource } from "@/library/source";

/** An engine that hasn't answered by now is starting or missing: search
 * shows the keyword half rather than wait. */
const ENGINE_TIMEOUT_MS = 4000;

export const desktopLibrary: LibrarySource = {
  // An organization's library is opened under the organization's id; this
  // computer's own library allows everything.
  getPermissions: async () => {
    const open = (await tauri.listLibraries().catch(() => [])).find((l) => l.open);
    if (!open || open.kind !== "organization") return ALL_PERMISSIONS;
    const status = await accountStatus().catch(() => null);
    const membership = status?.memberships.find((m) => m.orgId === open.id);
    return membership ? rolePermissions(membership.role) : ALL_PERMISSIONS;
  },

  listSongs: (sort) => (sort ? tauri.listSongsSorted(sort) : tauri.listSongs()),
  getSong: (...a) => tauri.getSong(...a),
  createSong: (...a) => tauri.createSong(...a),
  updateSong: (id, input) => tauri.updateSong(id, input),
  deleteSong: (...a) => tauri.deleteSong(...a),
  getChart: async (songId) => (await tauri.getSongCharts([songId]))[songId] ?? null,
  importCharts: (items) => tauri.importCharts(items),
  saveChart: async (songId, chart) => {
    if (!chart) return tauri.deleteSongChart(songId);
    await tauri.importCharts([
      { existing_song_id: songId, song: null, chart_json: chart.chart_json, original_key: chart.original_key, source_format: "editor" },
    ]);
  },
  listChartKeys: (...a) => tauri.listChartKeys(...a),
  listChartMeta: (...a) => tauri.listChartMeta(...a),
  listUsualKeys: () => tauri.listUsualKeys(),
  getSongKeys: (id) => tauri.getSongKeys(id),
  setSongKeyRange: (id, range) => tauri.setSongKeyRange(id, range),

  searchSongs: (...a) => tauri.searchSongs(...a),
  listRecentServices: (...a) => tauri.listRecentServices(...a),
  searchByMeaning: async (texts, limit) => {
    const reply = await Promise.race([
      requestSidecar({ kind: "semantic_search", texts, limit }, { timeoutMs: ENGINE_TIMEOUT_MS }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("engine not ready")), ENGINE_TIMEOUT_MS)),
    ]);
    return { status: reply.status, hits: reply.hits ?? [] };
  },

  listSetlists: (...a) => tauri.listSetlists(...a),
  getSetlist: (...a) => tauri.getSetlist(...a),
  createSetlist: (...a) => tauri.createSetlist(...a),
  renameSetlist: (...a) => tauri.updateSetlistName(...a),
  setServiceDate: (...a) => tauri.updateSetlistDate(...a),
  deleteSetlist: (...a) => tauri.deleteSetlist(...a),
  copySetlist: (...a) => tauri.duplicateSetlist(...a),

  addSong: (...a) => tauri.addSetlistItem(...a),
  addServiceItem: (...a) => tauri.addServiceItem(...a),
  removeItem: (...a) => tauri.removeSetlistItem(...a),
  reorderItems: (...a) => tauri.reorderSetlist(...a),
  setItemKey: (...a) => tauri.setSetlistItemKey(...a),
  setItemSlides: (...a) => tauri.setSetlistItemSlides(...a),
  setItemLook: (...a) => tauri.setSetlistItemLook(...a),
  setItemContent: async (setlistId, itemId, content, slidesOverride) => {
    await tauri.setSetlistItemContent(setlistId, itemId, content);
    if (slidesOverride !== undefined) await tauri.setSetlistItemSlides(setlistId, itemId, slidesOverride);
  },

  getLook: async () => parseLook((await tauri.getLibraryLook())?.display) ?? DEFAULT_LOOK,
  getScriptureLook: async () => parseLook((await tauri.getLibraryLook())?.scripture),

  listReadings: (...a) => tauri.listReadings(...a),
  saveReading: (...a) => tauri.saveReading(...a),
  deleteReading: (...a) => tauri.deleteReading(...a),

  onChange(listener) {
    if (!isInTauri()) return () => undefined;
    let off: (() => void) | undefined;
    let stopped = false;
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      const un = await listen(LIBRARY_CHANGED_EVENT, () => listener());
      if (stopped) un();
      else off = un;
    });
    return () => {
      stopped = true;
      off?.();
    };
  },
};
