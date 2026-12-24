/** A throwaway library for scoring Ask: public-domain hymns and invented
 * songs only, some broken the way bad imports are. */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";

import type { AssistantBackend, ToolSpec } from "@/assistant/backend";
import type { LibrarySource } from "@/library/source";

export const HYMNS: { title: string; author: string; body: string; order?: string; key?: string }[] = [
  { title: "Amazing Grace", author: "John Newton", key: "G", body: "[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me\n\n[Verse 2]\nTwas grace that taught my heart to fear\nAnd grace my fears relieved" },
  { title: "Amazing Grace", author: "Bench Writer", key: "D", body: "[Verse 1]\nAmazing grace has found me here\nBeside the morning river\n\n[Chorus]\nCarry me on carry me home" },
  { title: "Holy, Holy, Holy", author: "Reginald Heber", key: "D", body: "[Verse 1]\nHoly holy holy Lord God Almighty\nEarly in the morning our song shall rise to thee" },
  { title: "Be Thou My Vision", author: "Eleanor Hull", key: "Eb", body: "[Verse 1]\nBe thou my vision O Lord of my heart\nNaught be all else to me save that thou art" },
  { title: "Come Thou Fount", author: "Robert Robinson", key: "D", body: "[Verse 1]\nCome thou fount of every blessing\nTune my heart to sing thy grace" },
  { title: "It Is Well", author: "Horatio Spafford", key: "C", body: "[Verse 1]\nWhen peace like a river attendeth my way\nWhen sorrows like sea billows roll\n\n[Chorus]\nIt is well with my soul", order: "V1, C" },
  { title: "Blessed Assurance", author: "Fanny Crosby", body: "[Verse 1]\nBlessed assurance Jesus is mine\nO what a foretaste of glory divine\n\n[Chorus]\nThis is my story this is my song" },
  { title: "Crown Him with Many Crowns", author: "Matthew Bridges", key: "D", body: "[Verse 1]\nCrown him with many crowns\nThe Lamb upon his throne" },
  { title: "Nothing but the Blood", author: "Robert Lowry", key: "G", body: "[Verse 1]\nWhat can wash away my sin\nNothing but the blood of Jesus\n\n[Chorus]\nO precious is the flow\nThat makes me white as snow" },
  { title: "Joy to the World", author: "Isaac Watts", key: "D", body: "[Verse 1]\nJoy to the world the Lord is come\nLet earth receive her King" },
];

/** Broken songs: title, body, and what a fixed body must (not) have. */
export const BROKEN = [
  { title: "Harbour Light", body: "[Verse 1]\nThe har - bour light is burn - ing low\nAnd eve - ning finds the shore", fixed: "the harbour light is burning low and evening finds the shore" },
  { title: "Field of Morning", body: "[Verse 1]\nWalk me through the field of mor - ning\nTill the shadows fall a - way", fixed: "walk me through the field of morning till the shadows fall away" },
  { title: "Stone and River", body: "[Verse 1]\n$1 Stone and river sing together\nOver every quiet hill", fixed: "stone and river sing together over every quiet hill" },
  { title: "Bread for Winter", body: "[Verse 1]\nBread for winter wine for sorrow\nCarry us a - long the road x2", fixed: "bread for winter wine for sorrow carry us along the road" },
  { title: "Lantern Song", body: "[Verse 1]\nHold the lan - tern hold it high\nLight the pil - grim passing by", fixed: "hold the lantern hold it high light the pilgrim passing by" },
];

const A = ["silver", "quiet", "golden", "hidden", "distant", "gentle", "open", "winter", "summer", "evening"];
const B = ["valley", "garden", "harvest", "mountain", "window", "meadow", "ocean", "vineyard", "pathway", "orchard"];
/** A hundred plain invented songs, so "every song" is a real number. */
export const PLAIN = A.flatMap((a) => B.map((b) => ({ title: `${a[0]!.toUpperCase()}${a.slice(1)} ${b[0]!.toUpperCase()}${b.slice(1)}`, body: `[Verse 1]\nOver the ${a} ${b} we sing\nEvery morning brings a song\n\n[Chorus]\nLift the ${b} lift the day` })));

export const sql = (db: string, q: string): Record<string, unknown>[] => {
  const out = execFileSync("sqlite3", ["-json", db, `.timeout 5000`, q], { encoding: "utf8", maxBuffer: 1e8 }).trim();
  return out ? (JSON.parse(out) as Record<string, unknown>[]) : [];
};
const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** The app's own tools, over a library file, as its MCP server gives them. */
export class Tools {
  private proc: ChildProcess;
  private waiting = new Map<number, (r: { result?: { tools?: ToolSpec[]; instructions?: string; content?: { text: string }[]; isError?: boolean }; error?: { message: string } }) => void>();
  private next = 1;
  calls: string[] = [];
  constructor(app: string, public db: string) {
    this.proc = spawn(app, ["--mcp", "--db", db], { stdio: ["pipe", "pipe", "ignore"] });
    createInterface({ input: this.proc.stdout! }).on("line", (l) => {
      const m = JSON.parse(l) as { id: number };
      this.waiting.get(m.id)?.(m);
      this.waiting.delete(m.id);
    });
  }
  request(method: string, params: object) {
    const id = this.next++;
    this.proc.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return new Promise<Parameters<Parameters<typeof this.waiting.set>[1]>[0]>((r) => this.waiting.set(id, r));
  }
  async call(name: string, args: object) {
    this.calls.push(name);
    const r = await this.request("tools/call", { name, arguments: args });
    if (r.error) return { text: r.error.message, isError: true };
    return { text: r.result!.content!.map((c) => c.text).join("\n"), isError: !!r.result!.isError };
  }
  backend(key: string, app: "desktop" | "web" = "desktop"): AssistantBackend {
    return {
      app,
      key: async () => ({ baseUrl: "https://api.deepinfra.com/v1/openai", key, expiresAt: Date.now() + 9e5 }),
      tools: async () => {
        const init = await this.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ask-eval", version: "1" } });
        const { result } = await this.request("tools/list", {});
        return { tools: result!.tools!.filter((t) => !["find_song_files", "import_song_files"].includes(t.name)), instructions: init.result!.instructions ?? "" };
      },
      call: (n, a) => this.call(n, a),
    };
  }
  close() {
    this.proc.kill();
  }
}

/** The parts of the open library Ask reads without the model. */
export function source(db: string): LibrarySource {
  const items = (id: string) => sql(db, `select id, song_id, song_key from setlist_items where setlist_id=${quote(id)} order by position`);
  return {
    getPermissions: async () => ({ editSongs: true, editServices: true }),
    getSetlist: async (id: string) => {
      const s = sql(db, `select id, name from setlists where id=${quote(id)}`)[0];
      return s ? { ...s, items: items(id).map((i) => ({ ...i, song: sql(db, `select * from songs where id=${quote(String(i.song_id ?? ""))}`)[0] ?? null })) } : null;
    },
    getSong: async (id: string) => sql(db, `select * from songs where id=${quote(id)}`)[0] ?? null,
    listSongs: async () => sql(db, "select * from songs order by title"),
    listChartMeta: async () => Object.fromEntries(sql(db, "select song_id, original_key from song_charts").map((c) => [c.song_id, { key: c.original_key, tempo: null, time: null, has_chords: true }])),
  } as unknown as LibrarySource;
}

export async function build(app: string, db: string): Promise<void> {
  const t = new Tools(app, db);
  // Answered once the library file is made.
  await t.call("list_setlists", {});
  // A new library comes with a few example hymns: only ours here.
  for (const x of sql(db, "select id from songs")) await t.call("delete_song", { id: x.id });
  const ids = new Map<string, string>();
  for (const s of [...HYMNS, ...BROKEN, ...PLAIN] as (typeof HYMNS)[number][]) {
    const made = await t.call("create_song", { title: s.title, body_text: s.body, author: s.author ?? "Bench Writer", slide_order: s.order });
    if (made.isError) throw new Error(made.text);
    const id = (JSON.parse(made.text) as { id: string }).id;
    if (!ids.has(s.title)) ids.set(s.title, id);
    const key = s.author ? s.key : "G";
    if (key) sql(db, `insert into song_charts values (${quote(id)}, ${quote(JSON.stringify({ version: 1, key, tempo: 80, time: "4/4", sections: [{ label: "Verse 1", stanzas: [[{ text: s.body.split("\n")[1], chords: [{ pos: 0, chord: key }] }]] }] }))}, ${quote(key)}, 'chordpro', 0)`);
  }
  const at = (title: string) => ids.get(title)!;
  const service = (name: string, date: string, songs: [string, string?][]) => t.call("create_setlist", { name, service_date: date, songs: songs.map(([s, key]) => ({ song_id: at(s), ...(key ? { key } : {}) })) });
  await service("Sunday 13 Dec", "2026-12-13", [["Holy, Holy, Holy"], ["Be Thou My Vision", "D"], ["It Is Well"], ["Crown Him with Many Crowns"]]);
  await service("Sunday 20 Dec", "2026-12-20", [["Joy to the World"], ["Come Thou Fount", "C"], ["Nothing but the Blood"]]);
  await service("Sunday 27 Dec", "2026-12-27", [["Blessed Assurance"], ["Amazing Grace"], ["Harbour Light"]]);
  t.close();
  sql(db, "pragma wal_checkpoint(truncate)");
}
