/**
 * The services list's grouping, held to the cases the shared core is held to
 * too (`data/fixtures/service_groups.json`; Rust: `crates/core/src/service_list.rs`).
 * Times are midday UTC, so the day is the same in any time zone within 11 hours.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { groupServices } from "@/lib/setlistName";

interface Case {
  name: string;
  today: string;
  services: { id: string; name: string; service_date: string | null; created_at: number; last_used_at: number | null }[];
  upcoming: string[];
  past: string[];
}

const cases: Case[] = JSON.parse(
  readFileSync(path.join(__dirname, "..", "..", "data", "fixtures", "service_groups.json"), "utf-8"),
);

describe("services grouped as every app lists them", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const { upcoming, past } = groupServices(c.services, c.today);
    expect(upcoming.map((s) => s.id)).toEqual(c.upcoming);
    expect(past.map((s) => s.id)).toEqual(c.past);
  });
});
