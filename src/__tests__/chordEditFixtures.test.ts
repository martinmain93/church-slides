/**
 * Tapping a word to place or clear its chords (data/fixtures/chord_edit.json)
 * is what the TypeScript rules answer today. The Rust core is held to the
 * same file. If a rule changes on purpose, regenerate it:
 * `npx tsx scripts/chord_edit_fixtures.ts`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

import { chordEditFixtures } from "../../scripts/chord_edit_fixtures";

it("the shared chord-edit cases still match the TypeScript rules", () => {
  const stored = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "data", "fixtures", "chord_edit.json"), "utf-8"));
  expect(chordEditFixtures()).toEqual(stored);
});
