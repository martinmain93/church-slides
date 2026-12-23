/**
 * The chord rules' shared cases (data/fixtures/chords.json) are what the
 * TypeScript rules answer today: the Rust core is held to the same file. If a
 * rule changes on purpose, regenerate it: `npx tsx scripts/chord_fixtures.ts`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

import { chordFixtures, fitsNextFixtures, peerPlanFixtures, serviceItemFixtures, serviceNamingFixtures, serviceRowFixtures, slideOrderFixtures } from "../../scripts/chord_fixtures";

it("the shared chord cases still match the TypeScript rules", () => {
  const stored = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "data", "fixtures", "chords.json"), "utf-8"));
  expect(chordFixtures()).toEqual(stored);
});

it("the shared service-row cases still match the TypeScript rules", () => {
  const stored = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "data", "fixtures", "service_rows.json"), "utf-8"));
  expect(serviceRowFixtures()).toEqual(stored);
});

it("the shared Nearby matching cases still match the TypeScript rules", () => {
  const stored = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "data", "fixtures", "peer_plan.json"), "utf-8"));
  expect(peerPlanFixtures()).toEqual(stored);
});

it("the shared service-naming cases still match the TypeScript rules", () => {
  const stored = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "data", "fixtures", "service_naming.json"), "utf-8"));
  expect(serviceNamingFixtures()).toEqual(stored);
});

it("the shared Bible-reference and text-slide cases still match the TypeScript rules", () => {
  const stored = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "data", "fixtures", "service_items.json"), "utf-8"));
  expect(serviceItemFixtures()).toEqual(stored);
});

it("the shared slide-order cases still match the TypeScript rules", () => {
  const stored = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "data", "fixtures", "slide_order.json"), "utf-8"));
  expect(slideOrderFixtures()).toEqual(stored);
});

it("the shared Fits next cases still match the TypeScript rules", () => {
  const stored = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "data", "fixtures", "fits_next.json"), "utf-8"));
  expect(fitsNextFixtures()).toEqual(stored);
});
