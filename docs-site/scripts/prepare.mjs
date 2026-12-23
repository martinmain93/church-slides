// Puts the help articles (docs/help/) where Starlight reads them, for one
// version of the help. Its loader only looks in src/content/docs/, and links
// between articles have to carry the version's address, so they're copied in
// rather than read in place. Everything written here is git-ignored.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseArticle, plainText, toPage } from "../../src/help/article.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(here, "../docs/help");

/** Where the newest help lives: what search engines are pointed at. */
export const NEWEST = "https://churchslides.app/docs/";

export function prepare(base = "/docs/") {
  const contents = JSON.parse(readFileSync(join(source, "contents.json"), "utf8"));
  const articles = readdirSync(source)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .map((f) => parseArticle(f.slice(0, -3), readFileSync(join(source, f), "utf8")));

  const pages = join(here, "src/content/docs");
  rmSync(pages, { recursive: true, force: true });
  mkdirSync(pages, { recursive: true });
  for (const a of articles) writeFileSync(join(pages, `${a.slug}.md`), toPage(a, base, NEWEST));
  writeFileSync(
    join(pages, "index.mdx"),
    `---
title: How can we help?
description: Help with Church Slides, from the first song to the band's screens.
template: splash
head:
  - tag: link
    attrs: { rel: canonical, href: "${NEWEST}" }
---

import Home from "../../components/Home.astro";

<Home />
`,
  );

  const tabOf = (slug) => contents.tabs.find((t) => t.articles.includes(slug))?.label ?? "";
  mkdirSync(join(here, "public"), { recursive: true });
  writeFileSync(
    join(here, "public/search.json"),
    JSON.stringify(
      articles.map((a) => ({ slug: a.slug, title: a.title, tab: tabOf(a.slug), summary: a.summary, words: a.words, text: plainText(a.body) })),
    ),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) prepare(process.env.HELP_BASE);
