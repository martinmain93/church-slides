// Takes the help's pictures from the app itself, so they can all be retaken
// when a screen changes:
//
//   pnpm pictures                    all of them
//   pnpm pictures start-a-service    some of them
//
// It runs the interface in the installed Chrome with a made-up library: the
// hymns the app comes with (public domain) and invented names. There's no app
// shell or AI engine behind it, so three things a set-up Mac would answer are
// answered here instead (STAND_INS): the projector is connected, the AI can
// run, and a live service has it switched off.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

import { chromium } from "playwright-core";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const out = join(root, "docs/help/pictures");
const PORT = 1447;
const app = `http://localhost:${PORT}/`;

const STAND_INS = [
  ["/src/lib/presentation/projection.ts", /if \(!isInTauri\(\)\) return false;(\s*return invoke\("open_audience_window")/, "if (!isInTauri()) return true;$1"],
  ["/src/lib/mockTauri.ts", /state: "failed",\s*reason: "sidecar unavailable[^"]*"/, 'state: "ready"'],
  ["/src/components/presentation/AIStatusPill.tsx", /if \(!status && !startFailure\)/, "if (false)"],
];

/** For the homepage: the AI switched on and following the song. */
const AI_FOLLOWING = [
  "/src/lib/aiDecisions.ts",
  /(function useAiStatus\(\) \{\s*const \[snapshot, setSnapshot\] = useState)\(null\)/,
  '$1({ mode: "active", state: "tracking", lastDecisionTSeconds: null, lastOverrideTSeconds: null, resumesActive: false })',
];

/** The hymns every new library starts with, from the app's own list. */
function hymns() {
  const source = readFileSync(join(root, "crates/core/src/seed_hymns.rs"), "utf8");
  return [...source.matchAll(/SeedHymn \{\s*id: "([^"]+)",\s*title: "([^"]+)",\s*author: "([^"]+)",\s*copyright: "([^"]+)",\s*slide_order: "([^"]*)",\s*body: r#"([\s\S]*?)"#/g)].map(
    ([, id, title, author, copyright, slide_order, body_text], i) => ({
      id, title, author, copyright, slide_order: slide_order || null, body_text,
      ccli: null, default_tempo_wps: null, created_at: i, updated_at: i,
    }),
  );
}

/** A chart for the first verse of Amazing Grace, to its public-domain tune. */
const chart = {
  version: 1, key: "G", tempo: 80, time: "3/4",
  sections: [{
    label: "Verse 1", type: "verse", number: 1,
    stanzas: [[
      { text: "Amazing grace! How sweet the sound", chords: [[0, "G"], [15, "C"], [29, "G"]] },
      { text: "That saved a wretch like me!", chords: [[5, "G"], [25, "D"]] },
      { text: "I once was lost, but now am found;", chords: [[2, "G"], [17, "C"], [28, "G"]] },
      { text: "Was blind, but now I see.", chords: [[4, "Em"], [11, "D"], [21, "G"]] },
    ].map((l) => ({ text: l.text, chords: l.chords.map(([pos, chord]) => ({ pos, chord })) }))],
  }],
};

function library(songs, order, withChords) {
  const item = (id, i) => [`item_${i}`, { id: `item_${i}`, setlist_id: "sunday", song_id: id }];
  return {
    songs: Object.fromEntries(songs.map((s) => [s.id, s])),
    settings: { record_services: false, error_reports_asked: true, share_usage: false, theme: "dark" },
    setlists: order.length
      ? { sunday: { id: "sunday", name: "Sunday morning", created_at: 1, last_used_at: null, item_ids: order.map((_, i) => `item_${i}`) } }
      : {},
    setlist_items: Object.fromEntries(order.map(item)),
    charts: !withChords ? {} : { song_amazing_grace: { song_id: "song_amazing_grace", chart_json: JSON.stringify(chart), original_key: "G", source_format: "chordpro", updated_at: 1 } },
  };
}

const songs = hymns();
if (songs.length !== 4) throw new Error(`expected the app's four hymns, read ${songs.length}`);
const all = songs.map((s) => s.id);

const openService = (page) => page.getByText("Sunday morning").first().click();
const startService = async (page) => {
  await openService(page);
  await page.getByLabel("Other ways to start").click();
  await page.getByRole("menuitem", { name: /Operator view/ }).click();
  await page.getByText("Stop presenting").waitFor();
};

/** A band screen, told what to show as the slides computer would tell it. */
const bandScreen = async (page) => {
  const { title, author, id, body_text } = songs.find((s) => s.id === "song_amazing_grace");
  const slides = [{ section: { type: "other", number: 0 }, lyrics: "" }, ...body_text.split("\n\n").map((v, i) => ({ section: { type: "verse", number: i + 1 }, lyrics: v.replace(/^\[.*\]\n/, "") }))];
  const song = { itemId: "item_0", songId: id, title, author, slides, chart, transpose: 0 };
  await page.routeWebSocket(/\/ws$/, (ws) => ws.onMessage((m) => {
    if (m === "ping") return ws.send("pong");
    if (JSON.parse(m).type !== "hello") return;
    ws.send(JSON.stringify({ type: "welcome", role: "band" }));
    ws.send(JSON.stringify({ type: "setlist", data: { setlistId: "sunday", name: "Sunday morning", songs: [song], canAddSongs: false } }));
    ws.send(JSON.stringify({ type: "position", data: { itemIdx: 0, slideIdx: 2, itemId: "item_0", blankMode: "none" } }));
  }));
  await page.goto(`${app}?window=band&bandPort=1`);
  await page.getByRole("main").click();
  await page.locator("[data-testid=chart-controls]:not([data-shown])").waitFor({ state: "attached" });
};

/** Each picture is named for its article; `to` puts one somewhere else. */
const PICTURES = {
  homepage: {
    to: join(root, "site/screenshot-operator.webp"),
    aiFollowing: true,
    async show(page) {
      await startService(page);
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
    },
  },
  "band-and-leader-screens": { show: bandScreen },
  quickstart: {
    order: ["song_amazing_grace"],
    withChords: false, // As a new library is.
    async show(page) {
      await openService(page);
      await page.getByPlaceholder(/Search songs, lyrics/).fill("amazing grace");
      await page.getByTestId("new-text-slide").waitFor();
    },
  },
  "start-a-service": {
    async show(page) {
      await startService(page);
      await page.keyboard.press("ArrowRight");
    },
  },
  "build-a-service": { show: openService },
  "change-a-song-for-one-service": {
    async show(page) {
      await openService(page);
      await page.getByRole("button", { name: "Verse order", exact: true }).first().click();
      await page.getByTestId("add-to-order-btn").first().waitFor();
    },
  },
  "how-the-slides-look": {
    async show(page) {
      await openService(page);
      await page.getByLabel("More options").first().click();
      await page.getByRole("menuitem", { name: "Display look…" }).click();
    },
    of: "[role=dialog]",
  },
  "bring-your-songs-in": {
    async show(page) {
      await page.getByRole("button", { name: "Songs", exact: true }).first().click();
      await page.getByRole("button", { name: "Import", exact: true }).click();
    },
  },
  "chords-and-keys": {
    async show(page) {
      await page.getByRole("button", { name: "Songs", exact: true }).first().click();
      await page.getByText("Amazing Grace").first().click();
      await page.getByText("Hide chords").or(page.getByText("Show chords")).first().waitFor();
      if (await page.getByText("Show chords").count()) await page.getByText("Show chords").first().click();
    },
  },
};

const wanted = process.argv.slice(2);
const unknown = wanted.filter((w) => !PICTURES[w]);
if (unknown.length) throw new Error(`no picture called ${unknown.join(", ")}`);

const server = spawn("pnpm", ["exec", "vite", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], { cwd: root, stdio: "ignore", detached: true });
const failed = [];
try {
  for (let i = 0; ; i++) {
    if (await fetch(app).then((r) => r.ok, () => false)) break;
    if (i > 60) throw new Error("the interface didn't start");
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({ channel: "chrome" });
  mkdirSync(out, { recursive: true });
  const take = async ([name, { show, order = all, withChords = true, of, to, aiFollowing }]) => {
    const context = await browser.newContext({ viewport: { width: 1180, height: 740 }, deviceScaleFactor: 2, colorScheme: "dark" });
    for (const [path, from, to] of aiFollowing ? [...STAND_INS, AI_FOLLOWING] : STAND_INS) {
      await context.route((url) => url.pathname === path, async (route) => {
        const response = await route.fetch();
        const text = await response.text();
        // Served as JavaScript, without its types: match what's left.
        if (!from.test(text)) failed.push(`${path} changed: update STAND_INS`);
        await route.fulfill({ response, body: text.replace(from, to) });
      });
    }
    await context.addInitScript((state) => {
      localStorage.setItem("auto_presenter_mock_library_v1", state);
      localStorage.setItem("auto-presenter.ai-enabled", "0");
      // The microphone is chosen, or its setup opens over everything.
      localStorage.setItem("auto-presenter.audio-input-prefs", JSON.stringify({ setup_completed: true }));
    }, JSON.stringify(library(songs, order, withChords)));
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    try {
      await page.goto(app);
      await page.getByText("Services").first().waitFor();
      await show(page);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(500);
      await sharp(await (of ? page.locator(of).first() : page).screenshot({ animations: "disabled", caret: "hide" })).resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 86 }).toFile(to ?? join(out, `${name}.webp`));
      console.log(name);
    } catch (err) {
      failed.push(`${name}: ${err.message.split("\n").slice(0, 4).join(" ")}`);
    }
    await context.close();
  };
  await Promise.all(Object.entries(PICTURES).filter(([name]) => !wanted.length || wanted.includes(name)).map(take));
  await browser.close();
} finally {
  try {
    process.kill(-server.pid);
  } catch {
    // It had already stopped.
  }
}
if (failed.length) {
  console.error([...new Set(failed)].join("\n"));
  process.exit(1);
}
