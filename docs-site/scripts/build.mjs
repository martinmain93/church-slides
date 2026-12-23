// Builds the help into dist/: the newest at /docs/, and the same pages at this
// version's own address, /docs/0.6/, which the app links to so they keep
// matching it. scripts/release.sh copies dist/ into the website.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";

import { prepare } from "./prepare.mjs";

const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const minor = version.split(".").slice(0, 2).join(".");
const dist = new URL("../dist/", import.meta.url);
rmSync(dist, { recursive: true, force: true });

for (const [base, outDir] of [["/docs/", "./dist"], [`/docs/${minor}/`, `./dist/${minor}`]]) {
  prepare(base);
  const run = spawnSync("astro", ["build"], {
    stdio: "inherit",
    env: { ...process.env, HELP_BASE: base, HELP_OUT: outDir, ASTRO_TELEMETRY_DISABLED: "1" },
  });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
if (!existsSync(new URL(`${minor}/index.html`, dist))) throw new Error(`no help was built for ${minor}`);
