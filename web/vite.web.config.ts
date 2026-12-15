// The web app (app.churchslides.app): a static site, built into web/dist.
//   pnpm web:dev     http://localhost:1430 (add ?server=http://localhost:8787 for a local server)
//   pnpm web:build
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";

import { browserOnly } from "../scripts/vite-plugin-browser-only.mjs";
import { bundledPackages } from "../scripts/vite-plugin-bundled-packages.mjs";
import { woff2Only } from "../scripts/vite-plugin-woff2-only.mjs";

/** Error reports go to the same Sentry project as the desktop app's, and
 * only from a production build: the DSN comes from the environment or
 * scripts/release.local.env (git-ignored), so a build from source has none. */
function sentryDsn(): string {
  if (process.env.VITE_CHURCH_SLIDES_SENTRY_DSN !== undefined) return process.env.VITE_CHURCH_SLIDES_SENTRY_DSN;
  try {
    const env = fs.readFileSync(path.resolve(__dirname, "../scripts/release.local.env"), "utf8");
    return /^CHURCH_SLIDES_SENTRY_DSN=["']?([^"'\s#]*)/m.exec(env)?.[1] ?? "";
  } catch {
    return "";
  }
}

const version = (JSON.parse(fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8")) as { version: string }).version;

export default defineConfig(({ command }) => ({
  root: __dirname,
  define: {
    "import.meta.env.VITE_CHURCH_SLIDES_SENTRY_DSN": JSON.stringify(command === "build" ? sentryDsn() : ""),
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(version),
  },
  // browserOnly: nothing desktop-only, however deep the import.
  plugins: [browserOnly(), react(), woff2Only(), bundledPackages("web")],
  resolve: { alias: { "@": path.resolve(__dirname, "../src") } },
  css: { postcss: path.resolve(__dirname, "..") },
  build: {
    outDir: path.resolve(__dirname, "dist"),
    emptyOutDir: true,
    // Phones from the last few years (as the band page).
    target: ["es2020", "safari14", "chrome105"],
  },
  server: { port: 1430, strictPort: true },
}));
