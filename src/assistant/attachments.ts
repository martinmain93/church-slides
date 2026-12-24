/**
 * What can come with a request to Ask: photos (a handwritten song list) and
 * song files (chord sheets, ChordPro, …). Song files are imported by the
 * app's own importer, with the same choices the Import button makes by
 * default, before the model sees anything; the model gets a short report of
 * what came in, to check and fix with its tools. Ask never looks through the
 * computer for files: only what the person hands it.
 */

import type { Step } from "@/assistant/thread";
import { chartHasChords } from "@/lib/chords/chart";
import type { SongChart } from "@/core/library";
import type { LibrarySource } from "@/library/source";
import { isWholeLibraryFile, readImportFiles, SONG_FILE_EXTENSIONS } from "@/lib/chords/import";
import { defaultAction, planImport, resolveSongIds, toImportItem } from "@/lib/chords/import/plan";
import { chartToSong } from "@/lib/chords/import/toSong";
import type { ImportFileResult, LeadSheetCheck } from "@/lib/chords/import/types";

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

/** Another kind of document handed to Ask: a bulletin, an order of service. */
export interface AskDocument {
  name: string;
  text: string;
}
/** A document's text sent to the model, at most. */
const MAX_DOCUMENT_CHARS = 12_000;

/** Signs that a page is about a service or an event, not a song. (A time on
 * the quarter hour, or with am or pm: "John 3:16" is a verse.) */
const SURE = [/\b\d{1,2}[:.]\d{2}\s*(?:am|pm)\b|(?:^|[^\w\s]|\b(?:at|from|until|till|to|and|by|(?:sun|mon|tues|wednes|thurs|fri|satur)day|service|worship))[ \t]*\d{1,2}[:.](?:00|15|30|45)\b/im, /[^\s@]{1,64}@[^\s@.]{1,64}\.\w/, /\border of (?:service|worship)\b/i, /\bannouncements?\b/i, /\bbulletin\b/i, /\bcall to worship\b/i, /\bbenediction\b/i, /\brehearsal\b/i, /\bsermon\b/i];
const MAYBE = [/\bwelcome\b/i, /\bmessage:/i, /\boffering\b/i, /\bcommunion\b/i, /\bprayer\b/i, /\breading\b/i, /\bsunday\b/i, /\bpastor\b/i, /\bvolunteers?\b/i, /\b(?:january|february|march|april|june|july|august|september|october|november|december)\b/i, /^.{100,}$/m];

/** A PDF or text file that reads like a bulletin rather than a song. Chords
 * make it a song; a CCLI number, a slide order or a section heading makes it
 * one unless much else says bulletin (many print a hymn with its credits). */
export function isDocument(r: ImportFileResult): boolean {
  if (!r.text || r.leadSheet || !/\.(?:pdf|txt)$/i.test(r.fileName)) return false;
  if (r.songs.some((s) => chartHasChords(s.chart))) return false;
  const text = r.text.slice(0, MAX_DOCUMENT_CHARS);
  const songish = r.songs.some((s) => s.ccli || s.order?.length) || /^[ \t]*\[?(?:verse|chorus|bridge|refrain)\b[ \t\d:\]]*$/im.test(text);
  const sure = SURE.filter((x) => x.test(text)).length;
  const all = sure + MAYBE.filter((x) => x.test(text)).length;
  return songish ? sure > 1 && all >= 4 : sure > 0 && all >= 3;
}

const words = (s: string) => new Set(s.toLowerCase().replace(/^\s*\[.*\]\s*$/gm, " ").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));

/** A sheet whose words are plainly another song's than the library's one
 * with that title: its chords would have nothing to sit on. */
function anotherSong(sheet: string, inLibrary: string): boolean {
  const a = words(sheet);
  const b = words(inLibrary);
  if (Math.min(a.size, b.size) < 6) return false;
  const shared = [...a].filter((w) => b.has(w)).length;
  return shared / Math.min(a.size, b.size) < 0.35;
}

/** What came of the files handed to Ask. */
export interface AskImport {
  report: string;
  songIds: string[];
  /** What the person is shown for it: every song added, every file not read. */
  steps: Step[];
  /** Files that weren't songs, for the model to read. */
  documents: AskDocument[];
  /** Each song's sheet, as the file had it, to fix its words by. */
  sources: { songId: string; file: string; text: string }[];
  /** What takes back chords put on songs that were here already. */
  undo: ChartUndo[];
}

/** What an import puts on a song that was here already: its chords, and for
 * a song without them, section names, their order and credits. */
interface Imported {
  chart: SongChart | null;
  body_text: string;
  slide_order: string | null;
  author: string | null;
  ccli: string | null;
  copyright: string | null;
}

/** One song before and after a sheet was added to it. Undone here rather
 * than by the tool layer, which didn't make the change. */
export interface ChartUndo {
  type: "ask_chart";
  id: string;
  title: string;
  before: Imported;
  after: Imported;
}

export const isChartUndo = (r: unknown): r is ChartUndo => (r as { type?: unknown } | null)?.type === "ask_chart";

async function importedOn(library: LibrarySource, id: string): Promise<Imported | null> {
  const [song, chart] = await Promise.all([library.getSong(id), library.getChart(id)]);
  return song && { chart, body_text: song.body_text, slide_order: song.slide_order ?? null, author: song.author ?? null, ccli: song.ccli ?? null, copyright: song.copyright ?? null };
}
const alike = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Take off what an import put on a song, except what's changed since. */
export async function undoCharts(library: LibrarySource, records: readonly ChartUndo[]): Promise<{ undone: number; skipped: string[] }> {
  const skipped: string[] = [];
  let undone = 0;
  for (const r of [...records].reverse()) {
    const now = await importedOn(library, r.id);
    if (!now) {
      skipped.push(`${r.title} (deleted since)`);
      continue;
    }
    const put = (Object.keys(r.before) as (keyof Imported)[]).filter((k) => !alike(r.before[k], r.after[k]));
    const back = put.filter((k) => alike(now[k], r.after[k]));
    // (The words and the order that names their sections go together.)
    const both = put.includes("body_text") && !(back.includes("body_text") && alike(now.slide_order, r.after.slide_order));
    const take = both ? back.filter((k) => k !== "body_text" && k !== "slide_order") : back;
    const song = (await library.getSong(r.id))!;
    if (take.some((k) => k !== "chart")) {
      const next = { title: song.title, body_text: song.body_text, ccli: song.ccli, author: song.author, copyright: song.copyright, default_tempo_wps: song.default_tempo_wps, slide_order: song.slide_order };
      for (const k of take) if (k !== "chart") Object.assign(next, { [k]: r.before[k] });
      await library.updateSong(r.id, next, song);
    }
    if (take.includes("chart")) await library.saveChart(r.id, r.before.chart);
    if (take.length < put.length) skipped.push(`${song.title} (changed since)`);
    if (take.length || !put.length) undone++;
  }
  return { undone, skipped };
}

/** A line as a title: without the tag, number or key around it
 * ("{title: Holy}", "3. Holy (D)"). */
const asTitle = (line: string) =>
  // (Spaces first, and no more than a title's length: a line can be anything.)
  line
    .slice(0, 1000)
    .replace(/\s+/g, " ")
    .slice(0, 200)
    .replace(/^\s*[{[]?\s*(?:title|t)\s*:/i, "")
    .replace(/^\s*\d{1,3}[.)]\s+/, "")
    .replace(/[}\]]\s*$/, "")
    .replace(/\s*[-–([]\s*(?:key(?: of)?:?\s*)?[A-G][#b]?m?\s*[)\]]?\s*$/, "")
    .trim()
    .toLowerCase();

/** Each song's part of its file: a file of many songs is cut at the line that
 * is each title, in order. The whole text when they can't all be found. */
function songTexts(r: ImportFileResult): (string | undefined)[] {
  const text = r.text;
  if (!text || r.songs.length < 2) return r.songs.map(() => text);
  const at: number[] = [];
  let from = 0;
  for (const s of r.songs) {
    const title = asTitle(s.title);
    let hit = -1;
    for (let start = from; start < text.length; ) {
      const end = text.indexOf("\n", start) < 0 ? text.length : text.indexOf("\n", start);
      if (title && end - start <= title.length + 30 && asTitle(text.slice(start, end)) === title) {
        hit = start;
        from = end + 1;
        break;
      }
      start = end + 1;
    }
    if (hit < 0) return r.songs.map(() => text);
    at.push(hit);
  }
  return at.map((start, i) => text.slice(i ? start : 0, at[i + 1] ?? text.length));
}

/** Import song files into the open library and say what happened, for the
 * model: each song, whether it's new or joined a library song, its key, and
 * anything the importer had to guess. */
export async function importForAsk(
  library: LibrarySource,
  files: File[],
  readLeadSheet?: (fileName: string, bytes: Uint8Array) => Promise<LeadSheetCheck>,
  /** This person may add songs. */
  canAdd = true,
  /** Stopped, or a service started: nothing more goes in. */
  signal?: AbortSignal,
  /** Songs Ask has changed in this request: only their chords are touched,
   * so its own changes can still be undone after this one. */
  touched: ReadonlySet<string> = new Set(),
): Promise<AskImport> {
  const read = await readImportFiles(files, { isWholeLibrary: isWholeLibraryFile, readLeadSheet });
  if (read.wholeLibraryText !== null) {
    return { report: "A whole-library file was attached; it wasn't imported (that's done from the Library).", songIds: [], steps: files.map((f) => ({ title: "Not imported (add it from the Library)", name: f.name, failed: true })), documents: [], sources: [], undo: [] };
  }
  const isDoc = new Set(read.results.filter(isDocument));
  const documents = [...isDoc].map((r) => ({
    name: r.fileName,
    text: r.text!.length > MAX_DOCUMENT_CHARS ? `${r.text!.slice(0, MAX_DOCUMENT_CHARS)}\n(The file goes on, but only this much was read: say so.)` : r.text!,
  }));
  read.results = read.results.filter((r) => !isDoc.has(r));
  if (!read.results.length && documents.length) return { report: "", songIds: [], steps: [], documents, sources: [], undo: [] };
  if (!canAdd) {
    return {
      report: "The song files weren't imported: this person can't add songs to this library. Someone who can edit songs has to.",
      songIds: [],
      steps: read.results.map((r) => ({ title: "Not added (you can't add songs here)", name: r.fileName, failed: true })),
      documents,
      sources: [],
      undo: [],
    };
  }
  const songs = await library.listSongs();
  const rows = planImport(read.results, songs);
  const others = new Set(rows.filter((r) => defaultAction(r).kind === "attach" && anotherSong(chartToSong(r.song).body_text, r.match!.body_text)));
  const actions = new Map(rows.map((r) => [r.key, others.has(r) ? ({ kind: "new" } as const) : defaultAction(r)]));
  const chosen = rows.filter((r) => actions.get(r.key)!.kind !== "skip");
  const onto = [...new Map(chosen.filter((r) => actions.get(r.key)!.kind === "attach").map((r) => [r.match!.id, r.match!.title]))];
  const charts = onto.length ? await library.listChartMeta() : {};
  const before = new Map(await Promise.all(onto.map(async ([id]) => [id, await importedOn(library, id)] as const)));
  const held: string[] = [];
  const items = chosen.map((r) => {
    const item = toImportItem(r, actions.get(r.key)!, songs);
    if (!item.existing_song_id || !touched.has(item.existing_song_id)) return item;
    const { author, ccli, copyright } = item.fill_metadata ?? {};
    const credits = [author && `author ${author}`, ccli && `CCLI ${ccli}`, copyright && `copyright ${copyright}`].filter(Boolean);
    if (credits.length) held.push(`  The sheet for "${r.match!.title}" also gives ${credits.join(", ")}: set what the song hasn't got (update_song).`);
    return { ...item, relabel: null, fill_metadata: null };
  });
  if (signal?.aborted) throw new Error("Stopped.");
  const summary = chosen.length
    ? await library.importCharts(items)
    : { songs_created: 0, charts_attached: 0, song_ids: [] as string[] };
  const undo: ChartUndo[] = [];
  for (const [id, title] of onto) {
    const was = before.get(id);
    const now = await importedOn(library, id);
    if (was && now) undo.push({ type: "ask_chart", id, title, before: was, after: now });
  }
  const saved = new Map(chosen.map((r, i) => [r.key, summary.song_ids[i]!]));
  const byFile = resolveSongIds(rows, (r) => actions.get(r.key)!, saved);

  // (By the file's place, not its name: two folders can each have a "chart.pdf".)
  const texts = new Map<string, string | undefined>();
  read.results.forEach((r, i) => songTexts(r).forEach((t, n) => texts.set(`${i}:${r.fileName}#${n}`, t)));
  const sources: AskImport["sources"] = [];
  const steps: Step[] = [];
  const lines = rows.map((r) => {
    const a = actions.get(r.key)!;
    const id = saved.get(r.key) ?? (a.kind === "attach" ? a.songId : r.match?.id) ?? null;
    const text = texts.get(r.key);
    // A sheet for a song that had chords takes their place, key and all.
    const was = a.kind === "attach" ? before.get(a.songId)?.chart : null;
    const had = a.kind === "attach" && !!charts[a.songId]?.has_chords;
    const rekeyed = had && was?.original_key && r.song.chart.key && was.original_key !== r.song.chart.key ? `${was.original_key} to ${r.song.chart.key}` : "";
    // (The better of two copies is the song's sheet.)
    if (id && text && !r.betterCopy) sources.push({ songId: id, file: r.fileName, text });
    if (id && a.kind !== "skip") {
      steps.push({ title: others.has(r) ? "Added as a second song (its words are different)" : a.kind === "new" ? "Added" : had ? "Replaced the chords of" : "Added chords to", name: a.kind === "new" ? r.song.title : (r.match?.title ?? r.song.title), link: { kind: "song", id }, ...(rekeyed ? { detail: rekeyed } : {}), ...(a.kind === "new" ? { keeps: true } : {}), ...(others.has(r) ? { look: true } : {}) });
    } else if (a.kind === "skip" && !r.betterCopy) steps.push({ title: "Already in the library", name: r.match?.title ?? r.song.title, ...(id ? { link: { kind: "song" as const, id } } : {}), failed: true });
    const what =
      others.has(r)
        ? `added as a new song: the library has a "${r.match!.title}" already, but its words are different (song ${r.match!.id}), which services still use. Tell the person there are two now`
        : a.kind === "new"
        ? "added as a new song"
        : a.kind === "attach"
          ? `${had ? `chords replaced (it had some already${rekeyed ? `, and its key went from ${rekeyed}: tell the person` : ""}) in` : "chords added to"} the library's "${r.match?.title ?? r.song.title}"`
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
  lines.push(...held);
  const copies = [...new Set(rows.filter((r) => r.betterCopy).map((r) => r.fileName))];
  if (copies.length) steps.push({ title: "Same song as another file", name: `${copies.slice(0, 3).join(", ")}${copies.length > 3 ? ` and ${copies.length - 3} more` : ""}`, failed: true });
  if (read.duplicateFiles) steps.push({ title: `${read.duplicateFiles} cop${read.duplicateFiles === 1 ? "y" : "ies"} of the same file skipped`, failed: true });
  for (const f of read.results) {
    if (f.error || f.leadSheet || !f.songs.length) steps.push({ title: f.leadSheet ? "Not added (sheet music, not a chord sheet)" : /\.(?:docx?|pages|odt|rtf)$/i.test(f.fileName) ? "Can't read this kind of document (save it as a PDF and add that)" : "Couldn't read", name: f.fileName, failed: true });
    if (f.error) lines.push(`- ${f.fileName}: couldn't be read (${f.error}).`);
    else if (f.leadSheet) lines.push(`- ${f.fileName}: a lead sheet (notation), not a chord chart; not imported here.`);
    else if (!f.songs.length) lines.push(`- ${f.fileName}: no song found in it.`);
  }
  if (read.duplicateFiles) lines.push(`(${read.duplicateFiles} duplicate file${read.duplicateFiles === 1 ? "" : "s"} skipped.)`);
  const report = `The app imported the attached song files:\n${lines.join("\n")}\nCheck each new or changed song (get_song) and fix what the importer got wrong, by the sheet's own text (get_source_text).`;
  return { report, songIds: [...new Set(byFile.values())], steps, documents, sources, undo };
}
