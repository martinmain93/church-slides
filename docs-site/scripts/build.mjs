// Builds the help into dist/: the newest version at /docs/ and again at its own
// address (/docs/0.6/), which the app links to so the two keep matching, and
// each earlier version that has articles at its address, from its tag.
// scripts/release.sh copies dist/ into the website.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { helpVersions } from "../../src/help/versions.ts";
import { prepare, slugsIn, thisVersion } from "./prepare.mjs";

const here = fileURLToPath(new URL("..", import.meta.url));
const root = join(here, "..");
const git = (...args) => execFileSync("git", ["-C", root, ...args], { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 });

const { version: current } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const hasHelp = (tag) => {
  try {
    git("cat-file", "-e", `${tag}:docs/help/contents.json`);
    return true;
  } catch {
    return false;
  }
};

const earlier = join(here, ".earlier");
rmSync(earlier, { recursive: true, force: true });
const versions = helpVersions(current, git("tag", "-l", "v*").toString().split("\n"), hasHelp).map(({ name, tag }) => {
  if (!tag) return thisVersion();
  const into = join(earlier, name);
  mkdirSync(into, { recursive: true });
  execFileSync("tar", ["-x", "-C", into], { input: git("archive", tag, "docs/help") });
  const folder = join(into, "docs/help");
  return { name, folder, base: `/docs/${name}/`, slugs: slugsIn(folder) };
});

rmSync(join(here, "dist"), { recursive: true, force: true });
const newest = versions[0];
const builds = [
  { version: newest, base: newest.base, out: "./dist" },
  ...versions.map((version) => ({ version, base: `/docs/${version.name}/`, out: `./dist/${version.name}` })),
];
for (const { version, base, out } of builds) {
  prepare({ versions, version, base });
  const run = spawnSync("astro", ["build"], {
    stdio: "inherit",
    env: { ...process.env, HELP_BASE: base, HELP_OUT: out, ASTRO_TELEMETRY_DISABLED: "1" },
  });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
console.log(`Help built for ${versions.map((v) => v.name).join(", ")}.`);
