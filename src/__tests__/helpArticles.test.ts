/**
 * The help articles (docs/help/) against the app they describe: every name in
 * bold is still on a screen, every link goes somewhere, and every article has
 * what the site and its search need. How to write one: docs/help/README.md.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { articleLinks, boldNames, parseArticle, plainText, toPage, type Contents } from "@/help/article";

const root = join(__dirname, "../..");
const folder = join(root, "docs/help");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const articles = readdirSync(folder)
  .filter((f) => f.endsWith(".md") && f !== "README.md")
  .map((f) => parseArticle(f.slice(0, -3), readFileSync(join(folder, f), "utf8")));
const contents = JSON.parse(read("docs/help/contents.json")) as Contents;
const slugs = new Set(articles.map((a) => a.slug));

function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "__tests__" ? [] : sources(path);
    return /\.tsx?$/.test(e.name) ? [path] : [];
  });
}

/** The app's code without comments, where a removed button's name lives on. */
const app = sources("src")
  .filter((p) => !p.startsWith("src/help/"))
  .map(read)
  .join("\n")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "")
  .replace(/&rsquo;|’/g, "'");

/** Whether the app shows this text by itself, rather than having the letters
 * somewhere: between tags, quotes, or a tag and an {expression}. */
function onScreen(name: string): boolean {
  const text = name
    .replace(/’/g, "'")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/ /g, "\\s+");
  return new RegExp(`(?:[>"'\`}]|^)\\s*${text}\\s*(?:[<"'\`{]|$)`, "m").test(app);
}

/** Whether a `covers` path (a file, or a folder ending in /**) is there. */
const covered = (path: string) => existsSync(join(root, path.replace(/\/\*\*$/, "")));

describe.each(articles)("help: $slug", (a) => {
  it("has a title, a summary, search words, devices and the code it covers", () => {
    expect(a.title).not.toBe("");
    expect(a.summary).toMatch(/\.$/);
    expect(a.words.split(" ").length).toBeGreaterThan(3);
    expect(a.devices.length).toBeGreaterThan(0);
    for (const d of a.devices) expect(["computer", "web", "phone"]).toContain(d);
    expect(a.covers.length).toBeGreaterThan(0);
    expect(a.covers.filter((p) => !covered(p))).toEqual([]);
  });

  it("names only what the app shows", () => {
    expect(boldNames(a.body).filter((name) => !onScreen(name))).toEqual([]);
  });

  it("links only to articles there are", () => {
    expect(articleLinks(a.body).filter((slug) => !slugs.has(slug))).toEqual([]);
    // Every other link is a whole address: "/privacy" would break in the app.
    expect([...a.body.matchAll(/(?<!!\[[^\]]*)\]\(([^)]*)\)/g)].map((m) => m[1]!).filter((to) => !/^(https:\/\/|[\w-]+\.md)/.test(to))).toEqual([]);
  });

  it("has pictures that are there and say what they show", () => {
    for (const [, alt, file] of a.body.matchAll(/!\[([^\]]*)\]\(([^)]*)\)/g)) {
      expect(alt!.length).toBeGreaterThan(10);
      expect(existsSync(join(folder, file!)), file).toBe(true);
    }
  });

  it("is short, and keeps its technical part last", () => {
    const steps = a.body.replace(/^:::details[\s\S]*?^:::$/gm, "");
    // Per list: numbering starts again under each heading.
    expect(Math.max(0, ...[...steps.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1])))).toBeLessThanOrEqual(7);
    const parts = [...a.body.matchAll(/^:::details\[(.*)\]$/gm)].map((m) => m[1]);
    const technical = parts.indexOf("Technical details");
    if (technical >= 0) expect(technical).toBe(parts.length - 1);
    expect(a.body.match(/^:::$/gm)?.length ?? 0).toBe(parts.length);
  });
});

describe("the check on names", () => {
  it("knows a button from letters in the code", () => {
    expect(onScreen("Start service")).toBe(true);
    expect(onScreen("Start servic")).toBe(false);
    expect(onScreen("Start the service now")).toBe(false);
  });
});

describe("help contents", () => {
  it("puts every article under one tab", () => {
    expect(contents.tabs.flatMap((t) => t.articles).sort()).toEqual([...slugs].sort());
  });

  it("has home page cards that go somewhere", () => {
    expect(contents.home.filter((c) => !slugs.has(c.to))).toEqual([]);
  });
});

it("has every article the website links to", () => {
  const site = join(folder, "../../site");
  const pages = readdirSync(site).filter((f) => f.endsWith(".html") || f === "_redirects");
  const linked = pages.flatMap((f) => [...readFileSync(join(site, f), "utf8").matchAll(/\bdocs\/([a-z][\w-]*)\//g)].map((m) => m[1]!));
  expect(linked.length).toBeGreaterThan(1);
  expect(linked.filter((slug) => !articles.some((a) => a.slug === slug))).toEqual([]);
});

it("keeps no picture that no article shows", () => {
  const shown = articles.map((a) => a.body).join("\n");
  expect(readdirSync(join(folder, "pictures")).filter((f) => !shown.includes(`pictures/${f}`))).toEqual([]);
});

describe("the article format", () => {
  const source = `---
title: The "big" one
summary: A line.
words: some words
devices: [computer, web]
covers:
  - src/main.tsx
---

Press **Go**. See [another](another-one.md#part).

:::details[Less common]
Extra.
:::

:::details[Technical details]
Port 7777.
:::
`;
  const article = parseArticle("one", source);

  it("reads the front matter", () => {
    expect(article).toMatchObject({ title: 'The "big" one', devices: ["computer", "web"], covers: ["src/main.tsx"] });
  });

  it("refuses a line it can't read", () => {
    expect(() => parseArticle("one", source.replace("words:", "wrods:"))).toThrow(/wrods/);
  });

  it("makes a page with plain details and links to the same version", () => {
    const page = toPage(article, { base: "/docs/0.6/", canonical: "https://churchslides.app/docs/one/" });
    expect(page).toContain("](/docs/0.6/another-one/#part)");
    expect(page).toContain("<summary>Less common</summary>");
    expect(page).toContain('href: "https://churchslides.app/docs/one/"');
    expect(page).toContain("On the slides computer or the web app");
    expect(page).not.toContain(":::");
  });

  it("reads the same on Windows, where a checkout may end lines its own way", () => {
    const source = readFileSync(join(folder, "bible-passages-and-text-slides.md"), "utf8").replace(/\r\n/g, "\n");
    expect(parseArticle("a", source.replace(/\n/g, "\r\n"))).toEqual(parseArticle("a", source));
  });

  it("leaves technical details out of what search reads", () => {
    expect(plainText(article.body)).toBe("Press Go. See another. Less common Extra.");
  });
});
