import { describe, expect, it } from "vitest";

import { ApiError, OfflineError, socketUrlOk } from "@/lib/account/browserSignIn";
import { webLibrary } from "@/library/web";
import { memoryPersist } from "@/library/web/persist";
import { RecordStore, type PushChange, type PushResult } from "@/library/web/store";
import { LibrarySync, type Api } from "@/library/web/sync";
import { applySet, sameValue, type Fields } from "@/core/records";
import { parseStoredChart } from "@/lib/chords/chart";
import { textSlides } from "@/lib/serviceItemContent";
import { deleteSongMessage } from "@/lib/deleteSongText";
import { copiedService, groupServices, lastService, nameForDate, newService, nextServiceDate, rowDate } from "@/lib/setlistName";
import { unknownOrderTags } from "@/lib/slideSequence";
import { href, parseRoute } from "@/web/route";

// Public-domain words only (AGENTS.md).
const AMAZING = "[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me\n\n[Verse 2]\nTwas grace that taught my heart to fear";

/** A server that applies the protocol's rules: one change order, the last
 * change wins field by field, except a service's items (a stale replacement
 * is refused). Words made on an older version are kept as a revision, and
 * refs keep songs alive. */
type Row = {
  type: string;
  id: string;
  seq: number;
  deleted: boolean;
  fields: Fields;
  bodySeq: number;
  /** Who last wrote `items`, and in which change. Kept when the list is removed. */
  itemsVersion?: { seq: number; device: string };
};

class FakeServer {
  seq = 0;
  records = new Map<string, Row>();
  revisions: string[] = [];
  offline = false;
  /** A failure that isn't a member's role denial, when set. */
  fail: ApiError | null = null;
  role: "operator" | "set_leader" | "member" = "operator";
  pushes = 0;
  pulls = 0;

  api: Api = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
    if (this.offline) throw new OfflineError("Couldn't reach Church Slides.");
    if (method === "POST" && path.endsWith("/sync/push")) {
      this.pushes++;
      if (this.fail) throw this.fail;
      if (this.role === "member") throw new ApiError("Your role in this organization doesn't allow that.", 403, "forbidden");
      return this.push(body as { device?: string; changes: PushChange[] }) as T;
    }
    if (method === "GET" && path.includes("/sync/pull")) return this.pull(Number(new URL(`http://x${path}`).searchParams.get("after"))) as T;
    throw new Error(`unexpected ${method} ${path}`);
  };

  private push({ device = "", changes }: { device?: string; changes: PushChange[] }) {
    const results = changes.map((c) => {
      if (this.role === "set_leader" && c.type === "song") return { op: c.op, status: "refused", code: "forbidden", message: "" };
      const k = `${c.type}/${c.id}`;
      const old = this.records.get(k);
      if (c.delete) {
        const usedBy = [...this.records.values()].some(
          (r) => !r.deleted && Array.isArray(r.fields.refs) && (r.fields.refs as string[]).includes(`${c.type}:${c.id}`),
        );
        if (usedBy) return { op: c.op, status: "refused", code: "in_use", message: "" };
        this.seq++;
        this.records.set(k, { ...old!, seq: this.seq, deleted: true });
        return { op: c.op, status: "applied", seq: this.seq };
      }
      const last = old?.itemsVersion;
      if (
        c.type === "setlist" &&
        c.set &&
        "items" in c.set &&
        last &&
        last.seq > c.base &&
        last.device !== device &&
        !sameValue(old?.fields.items ?? null, c.set.items ?? null)
      ) {
        return { op: c.op, status: "refused", code: "stale", message: "This service's items changed on another device." };
      }
      let conflict = false;
      if (old && c.set && "body_text" in c.set && c.base < old.bodySeq) {
        this.revisions.push(String(old.fields.body_text));
        conflict = true;
      }
      this.seq++;
      const fields = applySet(old?.fields ?? {}, c.set ?? {});
      const itemsVersion =
        c.type === "setlist" && c.set && "items" in c.set ? { seq: this.seq, device } : old?.itemsVersion;
      this.records.set(k, {
        type: c.type,
        id: c.id,
        seq: this.seq,
        deleted: false,
        fields,
        bodySeq: c.set && "body_text" in c.set ? this.seq : (old?.bodySeq ?? 0),
        itemsVersion,
      });
      return { op: c.op, status: "applied", seq: this.seq, conflict };
    });
    return { results, latest: this.seq };
  }

  /** Forget everything, as a server restored from nothing would. */
  wipe() {
    this.records.clear();
    this.seq = 0;
  }

  private pull(after: number) {
    this.pulls++;
    const records = [...this.records.values()]
      .filter((r) => r.seq > after)
      .sort((a, b) => a.seq - b.seq)
      .map(({ type, id, seq, deleted, fields }) => ({ type, id, seq, deleted, fields }));
    return { records, seq: this.seq, more: false };
  }
}

async function device(server: FakeServer) {
  const store = await RecordStore.open(memoryPersist());
  const sync = new LibrarySync(store, server.api, "org1", "Grace Chapel");
  const lib = webLibrary(store, { changedHere: () => undefined, onChange: (l) => sync.onChange(l) });
  return { store, sync, lib };
}

describe("the web app's library", () => {
  it("a song made on one device shows on another", async () => {
    const server = new FakeServer();
    const phone = await device(server);
    const laptop = await device(server);
    const id = await phone.lib.createSong({ title: "Amazing Grace", body_text: AMAZING, author: "John Newton" });
    expect(phone.store.waiting).toBe(1);
    await phone.sync.syncNow();
    expect(phone.store.waiting).toBe(0);
    await laptop.sync.syncNow();
    const song = await laptop.lib.getSong(id);
    expect(song?.title).toBe("Amazing Grace");
    expect(song?.author).toBe("John Newton");
    expect(id).toMatch(/^song_[0-9a-z]{26}$/);
  });

  it("two devices editing different fields offline both keep their change", async () => {
    const server = new FakeServer();
    const a = await device(server);
    const b = await device(server);
    const id = await a.lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    await a.sync.syncNow();
    await b.sync.syncNow();

    await a.lib.updateSong(id, { title: "Amazing Grace (My Chains Are Gone)", body_text: AMAZING });
    await b.lib.updateSong(id, { title: "Amazing Grace", body_text: AMAZING, ccli: "22025" });
    await a.sync.syncNow();
    await b.sync.syncNow();
    await a.sync.syncNow();
    for (const d of [a, b]) {
      const s = await d.lib.getSong(id);
      expect(s?.title).toBe("Amazing Grace (My Chains Are Gone)");
      expect(s?.ccli).toBe("22025");
    }
    expect(server.revisions).toEqual([]);
  });

  it("words edited on an older version keep the other words as a revision", async () => {
    const server = new FakeServer();
    const a = await device(server);
    const b = await device(server);
    const id = await a.lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    await a.sync.syncNow();
    await b.sync.syncNow();

    await a.lib.updateSong(id, { title: "Amazing Grace", body_text: `${AMAZING}\nAnd grace my fears relieved` });
    await a.sync.syncNow();
    // b edits the words without having pulled a's: its change is on the older version.
    await b.lib.updateSong(id, { title: "Amazing Grace", body_text: `${AMAZING}\nHow precious did that grace appear` });
    await b.sync.syncNow();
    expect(server.revisions).toHaveLength(1);
    expect(server.revisions[0]).toContain("fears relieved");
  });

  it("lists songs in the order the service builder asks for, and their chart keys", async () => {
    const server = new FakeServer();
    const a = await device(server);
    const grace = await a.lib.createSong({ title: "Amazing Grace", body_text: AMAZING, ccli: null, author: null, copyright: null, slide_order: null });
    const doxology = await a.lib.createSong({ title: "Doxology", body_text: "[Verse 1]\nPraise God from whom all blessings flow", ccli: null, author: null, copyright: null, slide_order: null });
    const first = await a.lib.createSetlist("Sunday");
    await a.lib.addSong(first, doxology);
    const second = await a.lib.createSetlist("Next Sunday");
    await a.lib.addSong(second, doxology);
    await a.lib.addSong(second, grace);
    const sang = (await a.lib.listSongs("popular")).map((s) => s.id);
    expect(sang).toEqual([doxology, grace]);
    expect((await a.lib.listSongs()).map((s) => s.title)).toEqual(["Amazing Grace", "Doxology"]);
    // Like the desktop: each time in a service counts, so three times in
    // one service beats once each in two.
    const third = await a.lib.createSetlist("Carols");
    for (let n = 0; n < 3; n++) await a.lib.addSong(third, grace);
    expect((await a.lib.listSongs("popular")).map((s) => s.id)).toEqual([grace, doxology]);

    server.records.set(`song/song_c`, {
      type: "song",
      id: "song_c",
      seq: ++server.seq,
      deleted: false,
      bodySeq: server.seq,
      fields: { title: "Old Hundredth", body_text: "[Verse 1]\nAll people that on earth do dwell", created_at: 1, updated_at: 1, chart: { chart_json: "{}", original_key: "A" } },
    });
    await a.sync.syncNow();
    expect(await a.lib.listChartKeys()).toEqual({ song_c: "A" });
  });

  it("a passage added with its slides already made keeps them", async () => {
    const a = await device(new FakeServer());
    const id = await a.lib.createSetlist("Sunday");
    const item = await a.lib.addServiceItem(id, "scripture", { reference: "John 3:16" }, { slidesOverride: "For God so loved the world" });
    expect((await a.lib.getSetlist(id))?.items.find((i) => i.id === item)?.slides_override).toBe("For God so loved the world");
    const empty = await a.lib.addServiceItem(id, "scripture", { reference: "Psalm 23:1" }, { slidesOverride: "" });
    expect((await a.lib.getSetlist(id))?.items.find((i) => i.id === empty)?.slides_override).toBe("");
  });

  it("an edit to the words keeps the song's chords and other data", async () => {
    const server = new FakeServer();
    const a = await device(server);
    const id = "song_withchart";
    server.records.set(`song/${id}`, {
      type: "song",
      id,
      seq: ++server.seq,
      deleted: false,
      bodySeq: server.seq,
      fields: {
        title: "Amazing Grace",
        body_text: AMAZING,
        created_at: 1,
        updated_at: 1,
        chart: { chart_json: '{"version":1,"key":"G","tempo":null,"time":null,"sections":[]}', original_key: "G" },
        scriptures: [{ id: "x", reference: "Ephesians 2:8" }],
        some_newer_field: 7,
      },
    });
    await a.sync.syncNow();
    expect((await a.lib.getChart(id))?.original_key).toBe("G");
    await a.lib.updateSong(id, { title: "Amazing Grace", body_text: `${AMAZING}\nI once was lost` });
    const sent = a.store.nextPush();
    expect(Object.keys(sent[0]!.set!).sort()).toEqual(["body_text", "updated_at"]);
    await a.sync.syncNow();
    const f = server.records.get(`song/${id}`)!.fields;
    expect(f.chart).toBeTruthy();
    expect(f.scriptures).toBeTruthy();
    expect(f.some_newer_field).toBe(7);
  });

  it("a service is planned offline and goes up once back online", async () => {
    const server = new FakeServer();
    const phone = await device(server);
    const songId = await phone.lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    await phone.sync.syncNow();

    server.offline = true;
    const setId = await phone.lib.createSetlist("Sunday 29 Nov");
    const item = await phone.lib.addSong(setId, songId);
    await phone.lib.addServiceItem(setId, "scripture", { reference: "John 3:16" });
    await phone.lib.addServiceItem(setId, "text", { title: "Welcome", body: "Welcome\n\nNotices" });
    await phone.lib.setItemKey(setId, item, "A");
    await phone.sync.syncNow();
    expect(phone.sync.getStatus().state).toBe("offline");
    expect(phone.sync.getStatus().waiting).toBe(1);

    server.offline = false;
    await phone.sync.syncNow();
    expect(phone.sync.getStatus()).toMatchObject({ state: "ok", waiting: 0 });
    const f = server.records.get(`setlist/${setId}`)!.fields;
    expect(f.refs).toEqual([`song:${songId}`]);
    const items = f.items as Record<string, unknown>[];
    expect(items.map((i) => i.kind)).toEqual(["song", "scripture", "text"]);
    expect(items.map((i) => i.position)).toEqual([0, 1, 2]);
    expect(items[0]!.song_key).toBe("A");
    expect(JSON.parse(String(items[2]!.slides_override)).map((s: { lyrics: string }) => s.lyrics)).toEqual(["Welcome", "Notices"]);

    const laptop = await device(server);
    await laptop.sync.syncNow();
    const detail = await laptop.lib.getSetlist(setId);
    expect(detail?.items.map((i) => [i.kind, i.song?.title])).toEqual([
      ["song", "Amazing Grace"],
      // Shown as the desktop shows them: each its own song-shaped slides.
      ["scripture", "John 3:16"],
      ["text", "Welcome"],
    ]);
  });

  it("reordering and removing keep positions 0, 1, 2…", async () => {
    const server = new FakeServer();
    const d = await device(server);
    const s1 = await d.lib.createSong({ title: "A", body_text: "one" });
    const s2 = await d.lib.createSong({ title: "B", body_text: "two" });
    const s3 = await d.lib.createSong({ title: "C", body_text: "three" });
    const set = await d.lib.createSetlist("Evening");
    const i1 = await d.lib.addSong(set, s1);
    const i2 = await d.lib.addSong(set, s2);
    const i3 = await d.lib.addSong(set, s3);
    await d.lib.reorderItems(set, [i3, i1, i2]);
    await d.lib.removeItem(set, i1);
    const detail = await d.lib.getSetlist(set);
    expect(detail?.items.map((i) => [i.song?.title, i.position])).toEqual([
      ["C", 0],
      ["B", 1],
    ]);
  });

  it("deleting a song takes it out of the services that have it, as on the desktop", async () => {
    const server = new FakeServer();
    const d = await device(server);
    const songId = await d.lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    const other = await d.lib.createSong({ title: "Holy, Holy, Holy", body_text: "[Verse 1]\nHoly, holy, holy" });
    const set = await d.lib.createSetlist("Sunday");
    await d.lib.addSong(set, songId);
    await d.lib.addSong(set, other);
    await d.lib.deleteSong(songId);
    expect(await d.lib.getSong(songId)).toBeNull();
    expect((await d.lib.getSetlist(set))!.items.map((i) => i.song_id)).toEqual([other]);
    expect(deleteSongMessage(["Sunday 6 Dec"])).toMatch(/It's in 1 service \(Sunday 6 Dec\)\. It comes out of them/);
  });

  it("a change the server refuses is undone here, with the reason shown", async () => {
    const server = new FakeServer();
    const d = await device(server);
    const id = await d.lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    await d.sync.syncNow();
    server.role = "set_leader";
    await d.lib.updateSong(id, { title: "Renamed", body_text: AMAZING });
    let changed = 0;
    d.sync.onChange(() => changed++);
    await d.sync.syncNow();
    expect((await d.lib.getSong(id))?.title).toBe("Amazing Grace");
    expect(d.sync.getStatus().message).toMatch(/your role can't edit that in Grace Chapel/);
    expect(changed).toBeGreaterThan(0);
  });

  it("someone else's edit to another field isn't overwritten by a change waiting here", async () => {
    const server = new FakeServer();
    const a = await device(server);
    const b = await device(server);
    const id = await a.lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    await a.sync.syncNow();
    await b.sync.syncNow();
    server.offline = true;
    await b.lib.updateSong(id, { title: "Amazing Grace", body_text: AMAZING, author: "John Newton" });
    server.offline = false;
    await a.lib.updateSong(id, { title: "Amazing Grace", body_text: AMAZING, copyright: "Public domain" });
    await a.sync.syncNow();
    // b pulls a's copyright before its own author goes up; neither is lost.
    await b.sync.syncNow();
    await a.sync.syncNow();
    for (const d of [a, b]) {
      const s = await d.lib.getSong(id);
      expect([s?.author, s?.copyright]).toEqual(["John Newton", "Public domain"]);
    }
  });

  it("a deleted record made here and never sent is simply forgotten", async () => {
    const d = await device(new FakeServer());
    const id = await d.lib.createSong({ title: "Draft", body_text: "" });
    await d.lib.deleteSong(id);
    expect(d.store.waiting).toBe(0);
    expect(await d.lib.getSong(id)).toBeNull();
  });

  it("keeps the library and unsent changes between visits", async () => {
    const persist = memoryPersist();
    const server = new FakeServer();
    const store = await RecordStore.open(persist);
    const lib = webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined });
    const id = await lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    const again = await RecordStore.open(persist);
    expect(again.device).toBe(store.device);
    expect(again.waiting).toBe(1);
    const sync = new LibrarySync(again, server.api, "org1", "Grace Chapel");
    await sync.syncNow();
    expect(server.records.get(`song/${id}`)?.fields.title).toBe("Amazing Grace");
  });

  // --- Fixes after the 2026-11-25 review ---------------------------------------

  it("an editor opened before a pull sends only what it changed, on the version it opened", async () => {
    const server = new FakeServer();
    const web = await device(server);
    const desk = await device(server);
    const id = await desk.lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    await desk.sync.syncNow();
    await web.sync.syncNow();

    const opened = (await web.lib.getSong(id))!; // the editor opens
    await desk.lib.updateSong(id, { title: "Amazing Grace", body_text: `${AMAZING}\nI once was lost` });
    await desk.sync.syncNow();
    await web.sync.syncNow(); // the desktop's words arrive while it's open

    // Only the author was touched in the form; its words are the old ones.
    await web.lib.updateSong(id, { ...opened, author: "John Newton" }, opened);
    const sent = web.store.nextPush();
    expect(sent[0]!.set!.author).toBe("John Newton");
    expect(Object.keys(sent[0]!.set!).filter((k) => k !== "updated_at")).toEqual(["author"]);
    await web.sync.syncNow();
    expect(server.records.get(`song/${id}`)!.fields.body_text).toContain("I once was lost");

    // Changing the words too keeps the desktop's as a revision.
    const again = (await desk.lib.getSong(id))!;
    await desk.lib.updateSong(id, { ...again, body_text: `${AMAZING}\nBut now am found` });
    await desk.sync.syncNow();
    await web.lib.updateSong(id, { ...opened, body_text: `${AMAZING}\nWas blind but now I see` }, opened);
    await web.sync.syncNow();
    expect(server.revisions.at(-1)).toContain("But now am found");
  });

  it("a record deleted while its create is on its way up stays deleted", async () => {
    const server = new FakeServer();
    const d = await device(server);
    const id = await d.lib.createSetlist("Sunday 29 Nov", "2026-11-29");
    const batch = d.store.nextPush(); // the create goes up…
    await d.lib.deleteSetlist(id); // …and it's deleted before the answer
    const resp = (server.api as Api)<{ results: never[] }>("POST", "/orgs/org1/sync/push", { device: d.store.device, changes: batch });
    await d.store.afterPush(batch, (await resp).results);
    expect(d.store.waiting).toBe(1);
    await d.sync.syncNow();
    expect(server.records.get(`setlist/${id}`)?.deleted).toBe(true);
    expect(await d.lib.getSetlist(id)).toBeNull();
  });

  it("after the server's library is reset, waiting edits go up as whole records and the pages refresh", async () => {
    const server = new FakeServer();
    const d = await device(server);
    const id = await d.lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    await d.sync.syncNow();
    await d.lib.updateSong(id, { title: "Amazing Grace (Hymn)", body_text: AMAZING });
    expect(Object.keys(d.store.nextPush()[0]!.set!)).not.toContain("body_text");
    // The server's numbers went backwards (restored): download again.
    server.wipe();
    await d.store.reset();
    const f = d.store.nextPush()[0]!.set!;
    expect(f).toMatchObject({ title: "Amazing Grace (Hymn)", body_text: AMAZING });
    expect(f.created_at).toBeTypeOf("number");

    // And through the sync loop: a pull whose number is below ours resets.
    const e = await device(server);
    await e.sync.syncNow();
    let changed = 0;
    e.sync.onChange(() => changed++);
    e.store.cursor = 50;
    await e.sync.syncNow();
    expect(e.store.cursor).toBe(server.seq);
    expect(changed).toBeGreaterThan(0);
  });

  it("a push the role can't make at all is refused once, and pulling still happens", async () => {
    const server = new FakeServer();
    const d = await device(server);
    const id = await d.lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    await d.sync.syncNow();
    server.role = "member";
    await d.lib.updateSong(id, { title: "Renamed", body_text: AMAZING });
    const pulls = server.pulls;
    await d.sync.syncNow();
    expect(server.pushes).toBeLessThanOrEqual(3);
    expect(server.pulls).toBeGreaterThan(pulls);
    expect(d.store.waiting).toBe(0);
    expect((await d.lib.getSong(id))?.title).toBe("Amazing Grace");
    expect(d.sync.getStatus()).toMatchObject({ state: "ok" });
    expect(d.sync.getStatus().message).toMatch(/your role/);
  });

  it("two devices appending to one service both keep their item, even if one pushes before pulling", async () => {
    const server = new FakeServer();
    const a = await device(server);
    const b = await device(server);
    const list = await a.lib.createSetlist("Sunday");
    await a.lib.addServiceItem(list, "text", { title: "Welcome", body: "" });
    await a.sync.syncNow();
    await b.sync.syncNow();

    await a.lib.addServiceItem(list, "text", { title: "Prayer", body: "" });
    await b.lib.addServiceItem(list, "text", { title: "Notices", body: "" });
    await a.sync.syncNow();
    await b.sync.syncNow();
    await a.sync.syncNow();

    const titles = (items: { content?: string | null }[]) => items.map((i) => JSON.parse(i.content ?? "{}").title as string);
    // Added at the same place at the same time: in id order, the same everywhere.
    const want = titles((server.records.get(`setlist/${list}`)!.fields.items as { content: string }[]) ?? []);
    expect([...want].sort()).toEqual(["Notices", "Prayer", "Welcome"]);
    expect(want[0]).toBe("Welcome");
    expect(titles((await a.lib.getSetlist(list))!.items)).toEqual(want);
    expect(titles((await b.lib.getSetlist(list))!.items)).toEqual(want);
    expect(a.store.waiting).toBe(0);
    expect(b.store.waiting).toBe(0);
  });

  describe("a service list edited on two devices", () => {
    const titles = (items: { content?: string | null }[]) => items.map((i) => JSON.parse(i.content ?? "{}").title as string);
    async function twoDevices() {
      const server = new FakeServer();
      const a = await device(server);
      const b = await device(server);
      const list = await a.lib.createSetlist("Sunday");
      await a.lib.addServiceItem(list, "text", { title: "Welcome", body: "" });
      await a.sync.syncNow();
      await b.sync.syncNow();
      await b.lib.addServiceItem(list, "text", { title: "Notices", body: "" });
      await b.sync.syncNow();
      const onServer = () => titles(server.records.get(`setlist/${list}`)!.fields.items as { content: string }[]);
      return { server, a, b, list, onServer };
    }

    it("an item added while a rename was going up doesn't replace the other device's item", async () => {
      const { server, a, list, onServer } = await twoDevices();
      await a.lib.renameSetlist(list, "Sunday AM");
      const batch = a.store.nextPush();
      const res = (await server.api("POST", "org1/sync/push", { device: a.store.device, changes: batch })) as { results: PushResult[] };
      await a.lib.addServiceItem(list, "text", { title: "Prayer", body: "" });
      await a.store.afterPush(batch, res.results);
      // The next push goes up before any pull.
      await a.sync.syncNow();
      expect([...onServer()].sort()).toEqual(["Notices", "Prayer", "Welcome"]);
      expect(a.store.waiting).toBe(0);
    });

    it("an item added after a rename that couldn't go up still goes up", async () => {
      const { server, a, list, onServer } = await twoDevices();
      server.fail = new ApiError("The server failed.", 500, "internal");
      await a.lib.renameSetlist(list, "Sunday AM");
      await a.sync.syncNow();
      server.fail = null;
      await a.lib.addServiceItem(list, "text", { title: "Prayer", body: "" });
      await a.sync.syncNow();
      expect([...onServer()].sort()).toEqual(["Notices", "Prayer", "Welcome"]);
      expect(server.records.get(`setlist/${list}`)!.fields.name).toBe("Sunday AM");
      expect(a.store.waiting).toBe(0);
    });

    it("an item waiting to go up when the library is downloaded again still goes up", async () => {
      const { a, list, onServer } = await twoDevices();
      await a.lib.addServiceItem(list, "text", { title: "Prayer", body: "" });
      await a.store.reset();
      await a.sync.syncNow();
      expect(onServer()).toEqual(expect.arrayContaining(["Welcome", "Notices", "Prayer"]));
      expect(onServer()).toHaveLength(3);
      expect(a.store.waiting).toBe(0);
    });
  });

  it("a server error or a 403 that isn't a role denial leaves the change waiting", async () => {
    const server = new FakeServer();
    const d = await device(server);
    const id = await d.lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    await d.sync.syncNow();
    await d.lib.updateSong(id, { title: "Renamed", body_text: AMAZING });

    server.fail = new ApiError("The server failed.", 500, "internal");
    await d.sync.syncNow();
    expect(d.store.waiting).toBe(1);
    expect((await d.lib.getSong(id))?.title).toBe("Renamed");

    server.fail = new ApiError("no", 403, null);
    await d.sync.syncNow();
    expect(d.store.waiting).toBe(1);
    expect((await d.lib.getSong(id))?.title).toBe("Renamed");

    server.fail = null;
    server.offline = true;
    await d.sync.syncNow();
    expect(d.store.waiting).toBe(1);
    expect(d.sync.getStatus().state).toBe("offline");
  });

  it("renaming a service the desktop made sends only the name, and keeps item fields it doesn't know", async () => {
    const server = new FakeServer();
    const d = await device(server);
    const id = "setlist_fromdesk";
    // As serde_json sends them: keys sorted, plus a field from a newer app.
    server.records.set(`setlist/${id}`, {
      type: "setlist",
      id,
      seq: ++server.seq,
      deleted: false,
      bodySeq: 0,
      fields: {
        created_at: 1,
        items: [{ id: "item_1", kind: "text", content: '{"title":"Welcome"}', position: 0, slides_override: "[]", sparkle: true }],
        name: "Sunday",
      },
    });
    await d.sync.syncNow();
    await d.lib.renameSetlist(id, "Sunday morning");
    expect(d.store.nextPush()[0]!.set).toEqual({ name: "Sunday morning" });
    await d.lib.setServiceDate(id, "2026-11-29");
    await d.lib.reorderItems(id, ["item_1"]);
    await d.sync.syncNow();
    const f = server.records.get(`setlist/${id}`)!.fields;
    expect(f).toMatchObject({ name: "Sunday morning", service_date: "2026-11-29" });
    expect((f.items as Record<string, unknown>[])[0]!.sparkle).toBe(true);
  });

  it("a text item's slides are made as the desktop makes them", async () => {
    const d = await device(new FakeServer());
    const set = await d.lib.createSetlist("Sunday");
    const bare = await d.lib.addServiceItem(set, "text", { title: "Welcome", body: "" });
    const worded = await d.lib.addServiceItem(set, "text", { title: "Notices", body: "Coffee after\n\nPrayer at six" });
    const items = (await d.lib.getSetlist(set))!.items;
    const slides = (itemId: string) => JSON.parse(items.find((i) => i.id === itemId)!.slides_override!) as { lyrics: string }[];
    expect(items.find((i) => i.id === bare)!.slides_override).toBe(textSlides(["Welcome"]));
    expect(slides(worded).map((s) => s.lyrics)).toEqual(["Coffee after", "Prayer at six"]);

    await d.lib.setItemContent(set, worded, { title: "Notices" }, textSlides(["Coffee after"]));
    expect(JSON.parse((await d.lib.getSetlist(set))!.items[1]!.slides_override!)).toHaveLength(1);
  });

  it("someone else's library left in this browser is wiped when another person opens it", async () => {
    const persist = memoryPersist();
    const alice = await RecordStore.open(persist, "user_alice");
    const lib = webLibrary(alice, { changedHere: () => undefined, onChange: () => () => undefined });
    await lib.createSong({ title: "Amazing Grace", body_text: AMAZING });
    expect((await RecordStore.open(persist, "user_alice")).waiting).toBe(1);
    const bob = await RecordStore.open(persist, "user_bob");
    expect(bob.waiting).toBe(0);
    expect(bob.all("song")).toEqual([]);
  });
});

describe("services' dates and names", () => {
  it("a new service is for the first free Sunday, and never shares a name", () => {
    const wed = new Date(2026, 10, 25, 9); // Wednesday 25 Nov 2026
    expect(nextServiceDate(wed)).toBe("2026-11-29");
    expect(newService([], wed)).toEqual({ name: "Sunday 29 Nov", date: "2026-11-29" });
    // The coming Sunday has one: the next is the Sunday after.
    expect(newService([{ name: "Sunday 29 Nov", service_date: "2026-11-29" }], wed)).toEqual({ name: "Sunday 6 Dec", date: "2026-12-06" });
    // An old undated service with that name doesn't take the day, only the name.
    expect(newService([{ name: "Sunday 29 Nov" }], wed)).toEqual({ name: "Sunday 29 Nov (2)", date: "2026-11-29" });
  });

  it("a copy is for the week after the service it copies", () => {
    const wed = new Date(2026, 10, 25, 9);
    const dec6 = { name: "Sunday 6 Dec", service_date: "2026-12-06" };
    expect(copiedService(dec6, [dec6], wed)).toEqual({ name: "Sunday 13 Dec", date: "2026-12-13" });
    // A typed name is kept (made unique); a past service copies to the coming Sunday.
    const carols = { name: "Carol service", service_date: "2025-12-14" };
    expect(copiedService(carols, [carols], wed)).toEqual({ name: "Carol service (2)", date: "2026-11-29" });
    // Taken weeks are skipped.
    const dec13 = { name: "Sunday 13 Dec", service_date: "2026-12-13" };
    expect(copiedService(dec6, [dec6, dec13], wed).date).toBe("2026-12-20");
    // So is one made this year with a date for a name but no date set.
    const undated13 = { name: "Sunday 13 Dec", service_date: null, created_at: new Date(2026, 10, 20).getTime() };
    expect(copiedService(dec6, [dec6, undated13], wed).date).toBe("2026-12-20");
    // Last year's doesn't.
    const lastYears = { name: "Sunday 13 Dec", service_date: null, created_at: new Date(2025, 10, 20).getTime() };
    expect(copiedService(dec6, [dec6, lastYears], wed).date).toBe("2026-12-13");
  });

  it("a date name follows the date, however it got there; a typed one stays", () => {
    expect(nameForDate("Sunday 29 Nov", "2026-12-02", [])).toBe("Wednesday 2 Dec");
    expect(nameForDate("Wednesday 2 Dec", "2026-12-13", [])).toBe("Sunday 13 Dec");
    expect(nameForDate("Sunday 29 Nov (2)", "2026-12-06", ["Sunday 6 Dec"])).toBe("Sunday 6 Dec (2)");
    expect(nameForDate("Carol service", "2026-12-20", [])).toBe("Carol service");
  });

  it("a list shows the date only when the name doesn't already say it", () => {
    const now = new Date(2026, 10, 25);
    expect(rowDate({ name: "Sunday 6 Dec", service_date: "2026-12-06" }, now)).toBeNull();
    expect(rowDate({ name: "Carol service", service_date: "2026-12-20" }, now)).toBe("Sun 20 Dec");
    expect(rowDate({ name: "Sunday 3 Jan", service_date: "2027-01-03" }, now)).toBe("2027");
  });

  it("'copy last service' copies the latest one held, not a draft for next month", () => {
    const row = (id: string, service_date: string) => ({ id, name: id, service_date, created_at: 0, last_used_at: null });
    expect(lastService([row("next month", "2026-12-27"), row("last week", "2026-11-22"), row("before", "2026-11-15")], "2026-11-25")?.id).toBe("last week");
  });

  it("the services list puts coming services first, soonest at the top", () => {
    const recently = new Date(2026, 10, 20, 12).getTime();
    const row = (id: string, service_date: string | null, last_used_at: number | null = null, created_at = recently, name = id) => ({
      id,
      name,
      service_date,
      created_at,
      last_used_at,
    });
    const { upcoming, past } = groupServices(
      [
        row("old", "2026-11-01"),
        row("next", "2026-11-29"),
        row("later", "2026-12-06"),
        row("undated-run", null, new Date(2026, 9, 1, 12).getTime()),
        row("undated-planned", null),
        // Made before dates: the day comes from the name, or it's stale after two weeks.
        row("named-past", null, null, recently, "Sunday 22 Nov"),
        row("stale-draft", null, null, new Date(2026, 8, 11, 12).getTime()),
      ],
      "2026-11-25",
    );
    expect(upcoming.map((s) => s.id)).toEqual(["next", "later", "undated-planned"]);
    expect(past.map((s) => s.id)).toEqual(["named-past", "old", "undated-run", "stale-draft"]);
  });
});

describe("the web app's pieces", () => {
  it("a song link keeps its key and service, and a malformed one doesn't crash", () => {
    const link = href({ page: "song", id: "song_1", key: "A", from: "setlist_9", item: "item_3" });
    expect(parseRoute(link)).toEqual({ page: "song", id: "song_1", key: "A", from: "setlist_9", item: "item_3" });
    expect(parseRoute("#/songs/%E0")).toMatchObject({ page: "song", id: "%E0" });
    expect(parseRoute(href({ page: "service", id: "s", created: true }))).toEqual({ page: "service", id: "s", created: true });
  });

  it("the live socket must be on the account server", () => {
    expect(socketUrlOk("wss://api.churchslides.app/v1/orgs/x/sync/socket?t=1", "https://api.churchslides.app")).toBe(true);
    expect(socketUrlOk("wss://evil.example/socket", "https://api.churchslides.app")).toBe(false);
    expect(socketUrlOk("ws://api.churchslides.app/socket", "https://api.churchslides.app")).toBe(false);
    expect(socketUrlOk("ws://localhost:8787/socket", "http://localhost:8787")).toBe(true);
  });

  it("an Order naming sections the words don't have is caught", () => {
    expect(unknownOrderTags("V1, C, V2, X9", AMAZING)).toEqual(["C", "X9"]);
    expect(unknownOrderTags("V1 V2 V1", AMAZING)).toEqual([]);
  });

  it("a malformed chart from another device is cleaned, not crashed on", () => {
    const c = parseStoredChart('{"key":"G","sections":[{},{"label":"V","stanzas":[[{"text":"Amazing","chords":[{"pos":0,"chord":"G"},{}]}],"x"]}]}');
    expect(c?.sections).toEqual([
      { label: "", stanzas: [] },
      { label: "V", stanzas: [[{ text: "Amazing", chords: [{ pos: 0, chord: "G" }] }]] },
    ]);
    expect(parseStoredChart('{"sections":"no"}')).toBeNull();
  });

});

describe("searching songs on the web", () => {
  it("forgives accents, British spellings and a one-letter slip", async () => {
    const store = await RecordStore.open(memoryPersist());
    const l = webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined });
    for (const title of ["Safe Harbor", "My Saviour", "Amazing Grace", "Noël", "Holy, Holy, Holy"]) {
      await l.createSong({ title, body_text: "" });
    }
    const titles = async (q: string) => (await l.searchSongs(q)).map((s) => s.title);
    expect(await titles("harbour")).toEqual(["Safe Harbor"]);
    expect(await titles("savior")).toEqual(["My Saviour"]);
    expect(await titles("amazng")).toEqual(["Amazing Grace"]);
    expect(await titles("noel")).toEqual(["Noël"]);
    expect(await titles("hymn")).toEqual([]);
  });
});

describe("an organization whose library is still empty", () => {
  it("counts as downloaded once a pull has finished, not as a failed download", async () => {
    const { RecordStore } = await import("@/library/web/store");
    const { memoryPersist } = await import("@/library/web/persist");
    const persist = memoryPersist();
    const store = await RecordStore.open(persist, "u1");
    expect(store.downloaded).toBe(false);
    await store.afterPull([], 0);
    expect(store.downloaded).toBe(true);
    expect(store.empty).toBe(true);
    // And still after a reload.
    expect((await RecordStore.open(persist, "u1")).downloaded).toBe(true);
  });
});

describe("the web library's search and looks", () => {
  async function lib() {
    const store = await RecordStore.open(memoryPersist());
    return webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined });
  }

  it("finds songs as the desktop's search does: every word, by its start, the title first", async () => {
    const l = await lib();
    await l.createSong({ title: "Holy, Holy, Holy", body_text: "[Verse 1]\nEarly in the morning our song shall rise" });
    await l.createSong({ title: "Morning Has Broken", body_text: "[Verse 1]\nLike the first morning" });
    await l.createSong({ title: "Amazing Grace", body_text: AMAZING, author: "John Newton" });
    expect((await l.searchSongs("morn")).map((s) => s.title)).toEqual(["Morning Has Broken", "Holy, Holy, Holy"]);
    expect((await l.searchSongs("grace taught")).map((s) => s.title)).toEqual(["Amazing Grace"]);
    expect((await l.searchSongs("newton")).map((s) => s.title)).toEqual(["Amazing Grace"]);
    expect(await l.searchSongs("grace wolf")).toEqual([]);
    expect(await l.searchSongs("!!")).toEqual([]);
    expect((await l.searchSongs("")).map((s) => s.title)).toEqual(["Amazing Grace", "Holy, Holy, Holy", "Morning Has Broken"]);
    expect(await l.searchByMeaning(["praise"], 5)).toEqual({ status: "unavailable", hits: [] });
  });

  it("reads a chart's key, tempo and time signature", async () => {
    const l = await lib();
    const id = await l.createSong({ title: "Amazing Grace", body_text: AMAZING });
    await l.store.write("song", id, {
      ...l.store.get("song", id)!,
      chart: { chart_json: JSON.stringify({ key: "G", tempo: 72, time: "3/4", lines: [] }), original_key: "G" },
    });
    expect(await l.listChartMeta()).toEqual({ [id]: { key: "G", tempo: 72, time: "3/4", has_chords: false } });
  });

  it("searches the copyright line, without accents, and other endings of a word", async () => {
    const l = await lib();
    await l.createSong({ title: "Amazing Grace", body_text: AMAZING, copyright: "Public domain, Olney Hymns" });
    await l.createSong({ title: "Holy, Holy, Holy", body_text: "[Verse 1]\nAll thy works shall praise thy name" });
    await l.createSong({ title: "Noël Nouvelet", body_text: "[Verse 1]\nSing we now of Christmas" });
    expect((await l.searchSongs("olney")).map((s) => s.title)).toEqual(["Amazing Grace"]);
    expect((await l.searchSongs("noel")).map((s) => s.title)).toEqual(["Noël Nouvelet"]);
    expect((await l.searchSongs("praising")).map((s) => s.title)).toEqual(["Holy, Holy, Holy"]);
    expect((await l.searchSongs("works")).map((s) => s.title)).toEqual(["Holy, Holy, Holy"]);
  });

  it("still searches by key and tempo when one chart doesn't read", async () => {
    const l = await lib();
    const good = await l.createSong({ title: "Amazing Grace", body_text: AMAZING });
    const odd = await l.createSong({ title: "Holy, Holy, Holy", body_text: AMAZING });
    await l.store.write("song", good, { ...l.store.get("song", good)!, chart: { chart_json: '{"tempo":72}', original_key: "G" } });
    await l.store.write("song", odd, { ...l.store.get("song", odd)!, chart: { chart_json: "null", original_key: "D" } });
    expect(await l.listChartMeta()).toEqual({
      [good]: { key: "G", tempo: 72, time: null, has_chords: false },
      [odd]: { key: "D", tempo: null, time: null, has_chords: false },
    });
  });

  it("keeps an item's own look for the service", async () => {
    const l = await lib();
    const song = await l.createSong({ title: "Amazing Grace", body_text: AMAZING });
    const set = await l.createSetlist("Sunday");
    const item = await l.addSong(set, song);
    await l.setItemLook(set, item, '{"theme":"light"}');
    expect((await l.getSetlist(set))!.items[0]!.look).toBe('{"theme":"light"}');
    await l.setItemLook(set, item, null);
    expect((await l.getSetlist(set))!.items[0]!.look).toBeNull();
    expect(await l.getScriptureLook()).toBeNull();
  });
});
