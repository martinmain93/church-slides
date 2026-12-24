#!/usr/bin/env node
// Which help articles may need another look, going by the files that changed
// and each article's `covers` (docs/help/README.md):
//
//   node scripts/help_for_changes.mjs              this branch, against origin/main
//   node scripts/help_for_changes.mjs --release    since the last release
//   node scripts/help_for_changes.mjs <commit>     since any commit or tag
//
// It only lists them. Most changes don't change what people see.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";

import { parseArticle } from "../src/help/article.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).split("\n").filter(Boolean);

const arg = process.argv[2];
// The tag before this commit's own: a release is tagged before it's built.
const since =
  arg === "--release" ? git("describe", "--tags", "--match", "v*", "--abbrev=0", "HEAD~1")[0] : git("merge-base", arg ?? "origin/main", "HEAD")[0];
const changed = [...new Set([...git("diff", "--name-only", since), ...git("ls-files", "--others", "--exclude-standard")])];

const folder = join(root, "docs/help");
const articles = readdirSync(folder)
  .filter((f) => f.endsWith(".md") && f !== "README.md")
  .map((f) => {
    const { slug, covers } = parseArticle(f.slice(0, -3), readFileSync(join(folder, f), "utf8"));
    return { slug, covers, files: changed.filter((c) => covers.some((glob) => matchesGlob(c, glob))) };
  });

const touched = articles.filter((a) => a.files.length);
console.log(touched.length ? "Articles that cover changed files:" : "No article covers a changed file.");
for (const { slug, files } of touched) {
  const picture = existsSync(join(folder, `pictures/${slug}.webp`)) ? " (has a picture)" : "";
  const done = changed.includes(`docs/help/${slug}.md`) ? " (edited here)" : "";
  console.log(`- docs/help/${slug}.md${picture}${done}\n    ${files.slice(0, 4).join(", ")}${files.length > 4 ? `, and ${files.length - 4} more` : ""}`);
}

const uncovered = changed.filter(
  (c) => /^src\/(components|web|band)\/.*\.tsx$/.test(c) && !articles.some((a) => a.covers.some((glob) => matchesGlob(c, glob))),
);
if (uncovered.length) console.log(`\nChanged screens no article covers:\n${uncovered.map((c) => `- ${c}`).join("\n")}`);
