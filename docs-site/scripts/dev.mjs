// The help as it's written, at http://localhost:4321/docs/. Run it again after
// changing an article: they're copied in when it starts.
import { spawnSync } from "node:child_process";

import { prepare, thisVersion } from "./prepare.mjs";

const version = thisVersion();
prepare({ versions: [version], version, base: version.base });
spawnSync("astro", ["dev"], { stdio: "inherit", env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" } });
