// Puts one version's help articles where Starlight reads them. Its loader only
// looks in src/content/docs/, and links between articles have to carry the
// version's address, so they're copied in rather than read in place.
// Everything written here is git-ignored.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { answersIn, parseArticle, plainText, toPage } from "../../src/help/article.ts";
import { minorOf } from "../../src/help/versions.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
export const ARTICLES = join(here, "../docs/help");
const SITE = "https://churchslides.app";

export const slugsIn = (folder) =>
  readdirSync(folder)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .map((f) => f.slice(0, -3));

/** `versions`: every version of the help, newest first, as
 * { name, folder, base, slugs }. `version`: the one to prepare. `base`: where
 * it's going, which for the newest is also its own numbered address. */
export function prepare({ versions, version, base }) {
  const newest = versions[0];
  const old = version !== newest;
  const contents = JSON.parse(readFileSync(join(version.folder, "contents.json"), "utf8"));
  const articles = version.slugs.map((slug) => parseArticle(slug, readFileSync(join(version.folder, `${slug}.md`), "utf8")));

  const pages = join(here, "src/content/docs");
  rmSync(pages, { recursive: true, force: true });
  mkdirSync(pages, { recursive: true });
  if (existsSync(join(version.folder, "pictures"))) cpSync(join(version.folder, "pictures"), join(pages, "pictures"), { recursive: true });

  // Search engines and old bookmarks are pointed at the newest copy of a page.
  const canonical = (slug) => `${SITE}${newest.slugs.includes(slug) ? newest.base : base}${slug}/`;
  const notice = (slug) => {
    if (!old) return "";
    const same = slug === "" || newest.slugs.includes(slug);
    const to = `${newest.base}${same && slug ? `${slug}/` : ""}`;
    const link = same ? "See this page for the newest version" : "Go to the newest help";
    const missing = same ? "" : " This page isn't in the newest help.";
    return `banner:\n  content: ${JSON.stringify(`This is the help for version ${version.name}.${missing} <a href="${to}">${link}</a>`)}\n`;
  };
  for (const a of articles) {
    writeFileSync(join(pages, `${a.slug}.md`), toPage(a, { base, canonical: canonical(a.slug), extra: notice(a.slug) }));
  }
  writeFileSync(
    join(pages, "index.mdx"),
    `---
title: How can we help?
description: Help with Church Slides, from the first song to the band's screens.
template: splash
${notice("")}head:
  - tag: link
    attrs: { rel: canonical, href: "${SITE}${newest.base}" }
---

import Home from "../../components/Home.astro";

<Home />
`,
  );

  // What the site's own parts need: the tabs, the cards, the versions.
  writeFileSync(
    join(here, "src/help.json"),
    JSON.stringify({
      contents,
      titles: Object.fromEntries(articles.map((a) => [a.slug, a.title])),
      version: version.name,
      versions: versions.map(({ name, base: to, slugs }) => ({ name, base: to, slugs })),
    }),
  );

  const tabOf = (slug) => contents.tabs.find((t) => t.articles.includes(slug))?.label ?? "";
  mkdirSync(join(here, "public"), { recursive: true });
  cpSync(join(here, "../site/favicon.svg"), join(here, "public/favicon.svg"));
  writeFileSync(
    join(here, "public/search.json"),
    JSON.stringify(
      articles.map((a) => ({ slug: a.slug, title: a.title, tab: tabOf(a.slug), summary: a.summary, words: a.words, answers: answersIn(a.body), text: plainText(a.body) })),
    ),
  );
}

/** This checkout's articles, as a version. */
export function thisVersion() {
  const { version } = JSON.parse(readFileSync(join(here, "../package.json"), "utf8"));
  return { name: minorOf(version), folder: ARTICLES, base: "/docs/", slugs: slugsIn(ARTICLES) };
}
