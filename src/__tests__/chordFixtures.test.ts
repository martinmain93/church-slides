/**
 * The chord rules' shared cases (data/fixtures/chords.json) are what the
 * TypeScript rules answer today: the Rust core is held to the same file. If a
 * rule changes on purpose, regenerate it: `npx tsx scripts/chord_fixtures.ts`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

import { chordFixtures } from "../../scripts/chord_fixtures";

it("the shared chord cases still match the TypeScript rules", () => {
  const stored = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "data", "fixtures", "chords.json"), "utf-8"));
  expect(chordFixtures()).toEqual(stored);
});
