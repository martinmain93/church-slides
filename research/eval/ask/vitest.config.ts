import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": process.env.ASK_SRC ?? path.resolve(__dirname, "../../../src") } },
  test: { root: __dirname, include: ["*.eval.ts"], environment: "jsdom", testTimeout: 600_000, hookTimeout: 60_000, maxConcurrency: 6 },
});
