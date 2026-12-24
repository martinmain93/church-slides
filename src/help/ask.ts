/**
 * The help articles for Ask: its "how do I…" answers come from the same
 * articles as the website (docs/help/), built into the app, so they match the
 * version the person has and need no internet to look up.
 */
import { answersIn, devicesLine, parseArticle, plainText, type Article } from "@/help/article";
import { helpSearch } from "@/help/search";
import { helpUrl } from "@/lib/siteLinks";

const files = import.meta.glob<string>(["../../docs/help/*.md", "!../../docs/help/README.md"], { query: "?raw", import: "default", eager: true });

const articles = new Map<string, Article>(
  Object.entries(files).map(([path, source]) => {
    const slug = path.replace(/^.*\/|\.md$/g, "");
    return [slug, parseArticle(slug, source)];
  }),
);

const search = helpSearch(
  [...articles.values()].map((a) => ({ slug: a.slug, title: a.title, tab: "", summary: a.summary, words: a.words, answers: answersIn(a.body), text: plainText(a.body) })),
);

type App = "desktop" | "web";

/** Which device the steps are for, said plainly when it isn't this one. */
function whereFor(a: Article, app: App): string {
  if (app === "web" && !a.devices.includes("web")) return "Not in the web app, except where it says so: these steps are for the slides computer (the desktop app).";
  if (app === "desktop" && !a.devices.includes("computer")) return `Not in the desktop app: these steps are for ${devicesLine(a.devices)}.`;
  return `On ${devicesLine(a.devices)}.`;
}

/** An article for the model to read: the steps, and for the best match the
 * folded parts too, but never "Technical details". */
function forAsk(a: Article, whole: boolean, app: App): string {
  const body = a.body
    .replace(/^:::details\[Technical details\]\n[\s\S]*?^:::$/gm, "")
    .replace(/^:::details\[(.*)\]\n([\s\S]*?)^:::$/gm, (_, title: string, text: string) => (whole ? `${title}\n${text}` : ""))
    .replace(/!\[[^\]]*\]\([^)]*\)\n*/g, "")
    .replace(/\[([^\]]*)\]\([\w-]+\.md[^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\((https:[^)]*)\)/g, "$1 ($2)")
    .replace(/\*\*/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return `${a.title}\n${whereFor(a, app)} ${a.summary}\n${body}\nFull article: ${helpUrl(a.slug)}`;
}

/** The articles that fit a question best, for someone using `app`, or the list
 * when none does. */
export function help(question: string, app: App = "desktop"): string {
  const found = search(question, 3).map((e) => articles.get(e.slug)!);
  if (!found.length) {
    return `Nothing in the help fits that. It covers:\n${[...articles.values()].map((a) => `- ${a.title}`).join("\n")}\nIf none of these is it, say you don't know: don't guess at a button or setting.`;
  }
  const text = found.map((a, i) => forAsk(a, i === 0, app)).join("\n\n---\n\n");
  return `${text}\n\n---\n\nThey're using the ${app === "web" ? "web app, perhaps on a phone" : "desktop app"}. Give only the steps that answer the question, and say so when they're done on another device. If none of these answers it, say you don't know: don't guess at a button or setting.`;
}
