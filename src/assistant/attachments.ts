/**
 * What can come with a request to Ask: photos (a handwritten song list) and
 * song files (chord sheets, ChordPro, …). Song files are imported by the
 * app's own importer, with the same choices the Import button makes by
 * default, before the model sees anything; the model gets a short report of
 * what came in, to check and fix with its tools. Ask never looks through the
 * computer for files: only what the person hands it.
 */

import type { LibrarySource } from "@/library/source";
import { isWholeLibraryFile, readImportFiles, SONG_FILE_EXTENSIONS } from "@/lib/chords/import";
import { defaultAction, planImport, resolveSongIds, toImportItem } from "@/lib/chords/import/plan";
import type { LeadSheetCheck } from "@/lib/chords/import/types";

/** What the file picker offers: photos and song files. */
export const ATTACH_ACCEPT = ["image/*", ...SONG_FILE_EXTENSIONS].join(",");

export const isImage = (f: File) => f.type.startsWith("image/");

/** A photo, made small enough to send (a phone's photo is several MB):
 * the long side at most `max` pixels, as JPEG. Decoded through an <img>
 * rather than createImageBitmap, which the Safari 14 web view (macOS
 * 10.15/11) lacks; both apply the photo's EXIF rotation. */
export async function photoForAsk(file: File, max = 1600): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The photo couldn't be read."));
    img.src = src;
  });
}

/** Import song files into the open library and say what happened, for the
 * model: each song, whether it's new or joined a library song, its key, and
 * anything the importer had to guess. */
export async function importForAsk(
  library: LibrarySource,
  files: File[],
  readLeadSheet?: (fileName: string, bytes: Uint8Array) => Promise<LeadSheetCheck>,
): Promise<{ report: string; songIds: string[] }> {
  const read = await readImportFiles(files, { isWholeLibrary: isWholeLibraryFile, readLeadSheet });
  if (read.wholeLibraryText !== null) {
    return { report: "A whole-library file was attached; it wasn't imported (that's done from the Library).", songIds: [] };
  }
  const songs = await library.listSongs();
  const rows = planImport(read.results, songs);
  const actions = new Map(rows.map((r) => [r.key, defaultAction(r)]));
  const chosen = rows.filter((r) => actions.get(r.key)!.kind !== "skip");
  const summary = chosen.length
    ? await library.importCharts(chosen.map((r) => toImportItem(r, actions.get(r.key)!, songs)))
    : { songs_created: 0, charts_attached: 0, song_ids: [] as string[] };
  const saved = new Map(chosen.map((r, i) => [r.key, summary.song_ids[i]!]));
  const byFile = resolveSongIds(rows, (r) => actions.get(r.key)!, saved);

  const lines = rows.map((r) => {
    const a = actions.get(r.key)!;
    const id = saved.get(r.key) ?? (a.kind === "attach" ? a.songId : r.match?.id) ?? null;
    const what =
      a.kind === "new"
        ? "added as a new song"
        : a.kind === "attach"
          ? `chords added to the library's "${r.match?.title ?? r.song.title}"`
          : r.betterCopy
            ? "skipped: another file is a better copy of the same song"
            : `already in the library as "${r.match?.title ?? r.song.title}" (left as it was)`;
    const facts = [
      `key ${r.song.chart.key ?? "not found"}`,
      r.hasChords ? "has chords" : "no chords",
      `${r.slideCount} slides`,
      r.song.order ? `order ${r.song.order.join(", ")}` : null,
    ].filter(Boolean);
    const warnings = [...new Set([...(r.matchNote ? [r.matchNote] : []), ...r.song.warnings])];
    return [
      `- ${r.fileName}: "${r.song.title}" — ${what}${id ? ` (song ${id})` : ""}; ${facts.join("; ")}.`,
      ...warnings.map((w) => `  Importer note: ${w}`),
    ].join("\n");
  });
  for (const f of read.results) {
    if (f.error) lines.push(`- ${f.fileName}: couldn't be read (${f.error}).`);
    else if (f.leadSheet) lines.push(`- ${f.fileName}: a lead sheet (notation), not a chord chart; not imported here.`);
  }
  if (read.duplicateFiles) lines.push(`(${read.duplicateFiles} duplicate file${read.duplicateFiles === 1 ? "" : "s"} skipped.)`);
  const report = `The app imported the attached song files:\n${lines.join("\n")}\nCheck each new or changed song (get_song) and fix what the importer got wrong.`;
  return { report, songIds: [...new Set(byFile.values())] };
}
