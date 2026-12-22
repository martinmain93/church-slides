// The web app for its staging address (web/wrangler.jsonc, env "staging"):
// the same build, with sign-in documents that name that address, no error
// reports, and kept out of search engines.
import { execSync } from "node:child_process";
import fs from "node:fs";

const LIVE = "https://app.churchslides.app";
const STAGING = "https://church-slides-web-staging.martinmain93.workers.dev";

execSync("pnpm web:build", { stdio: "inherit", env: { ...process.env, VITE_CHURCH_SLIDES_SENTRY_DSN: "" } });
const doc = "web/dist/oauth/web-app-client.json";
fs.writeFileSync(doc, fs.readFileSync(doc, "utf8").replaceAll(LIVE, STAGING));
fs.writeFileSync("web/dist/robots.txt", "User-agent: *\nDisallow: /\n");
