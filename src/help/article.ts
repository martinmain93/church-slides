/**
 * The help articles' format (docs/help/, docs/roadmap/HELP_DOCS.md): reading
 * one, and turning it into a page of the help site.
 *
 * Shared by the site's build (docs-site/scripts, which Node runs as it is, so
 * only type syntax that can be erased) and the checks in helpArticles.test.ts.
 */

export type Device = "computer" | "web" | "phone";

export interface Article {
  /** The file's name without ".md", and its address on the site. */
  slug: string;
  title: string;
  summary: string;
  /** What people call it, for search. Never shown. */
  words: string;
  devices: Device[];
  /** The code it describes, as paths from the repo's root. */
  covers: string[];
  body: string;
}

/** docs/help/contents.json: the home page's cards and the left tabs. */
export interface Contents {
  home: { title: string; text: string; to: string }[];
  tabs: { label: string; articles: string[] }[];
}

const DEVICE_NAMES: Record<Device, string> = {
  computer: "the slides computer",
  web: "the web app",
  phone: "the iPhone and iPad app",
};

/** Reads an article. Throws on a line it doesn't know, so a typo is noticed. */
export function parseArticle(slug: string, source: string): Article {
  // A Windows checkout may end its lines with \r\n.
  const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replace(/\r\n/g, "\n"));
  if (!parts) throw new Error(`${slug}: no front matter`);
  const one: Record<string, string> = {};
  const lists: Record<string, string[]> = {};
  let list: string[] | null = null;
  for (const line of parts[1]!.split("\n")) {
    const item = /^\s+- (.+)$/.exec(line);
    if (item && list) {
      list.push(item[1]!.trim());
      continue;
    }
    const field = /^(title|summary|words|devices|covers):\s*(.*)$/.exec(line);
    if (!field) throw new Error(`${slug}: can't read "${line}"`);
    const [, name, value] = field as unknown as [string, string, string];
    list = null;
    if (value.startsWith("[")) lists[name] = value.slice(1, -1).split(",").map((v) => v.trim()).filter(Boolean);
    else if (value) one[name] = value;
    else list = lists[name] = [];
  }
  return {
    slug,
    title: one.title ?? "",
    summary: one.summary ?? "",
    words: one.words ?? "",
    devices: (lists.devices ?? []) as Device[],
    covers: lists.covers ?? [],
    body: parts[2]!.trim(),
  };
}

/** Names on screen the article mentions: everything in **bold**. */
export function boldNames(body: string): string[] {
  return [...body.matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]!);
}

/** Other articles it links to, as slugs: `[words](other-article.md)`. */
export function articleLinks(body: string): string[] {
  return [...body.matchAll(/\]\(([\w-]+)\.md(?:#[\w-]*)?\)/g)].map((m) => m[1]!);
}

/** The titles of its folded parts, which are questions people have. */
export function answersIn(body: string): string {
  return [...body.matchAll(/^:::details\[(.*)\]$/gm)].map((m) => m[1]!).filter((t) => t !== "Technical details").join(" ");
}

/** The words of an article for search: no markup, and no "Technical details",
 * which would bring up a plain question's article for the wrong reason. */
export function plainText(body: string): string {
  return body
    .replace(/^:::details\[Technical details\]\n[\s\S]*?^:::$/gm, "")
    .replace(/^:::details\[(.*)\]$/gm, "$1")
    .replace(/^:::$/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\]\([^)]*\)/g, "")
    .replace(/[*_`#[\]|>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** "On the slides computer or the web app." */
export function devicesLine(devices: Device[]): string {
  const names = devices.map((d) => DEVICE_NAMES[d]);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : (names[0] ?? "");
}

/** "I don't have an organization" → "i-dont-have-an-organization", to link to it. */
function anchor(name: string): string {
  return name.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** The article as the page the site's framework reads. `base` is where this
 * version of the help lives ("/docs/", "/docs/0.6/"), `canonical` the address
 * search engines should list, and `extra` more lines for the page's settings. */
export function toPage(article: Article, { base, canonical, extra = "" }: { base: string; canonical: string; extra?: string }): string {
  const body = article.body
    .replace(/\]\(([\w-]+)\.md(#[\w-]*)?\)/g, (_, slug: string, hash = "") => `](${base}${slug}/${hash})`)
    // A plain <details>, so it opens without JavaScript.
    .replace(/^:::details\[(.*)\]$/gm, (_, name: string) => `<details id="${anchor(name)}">\n<summary>${escapeHtml(name)}</summary>\n`)
    .replace(/^:::$/gm, "\n</details>");
  return `---
title: ${JSON.stringify(article.title)}
description: ${JSON.stringify(article.summary)}
head:
  - tag: link
    attrs: { rel: canonical, href: ${JSON.stringify(canonical)} }
${extra}---

<p class="help-summary">${escapeHtml(article.summary)}</p>
<p class="help-devices">On ${escapeHtml(devicesLine(article.devices))}</p>

${body}
`;
}
