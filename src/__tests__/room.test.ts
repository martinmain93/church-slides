import { describe, expect, it } from "vitest";

import { Commands, HostClock, isOlder, LATE_MS, Moves, PERSON_HOLD_MS, TAP_WAIT_MS } from "@/core/room";

describe("a person beats the AI", () => {
  it("refuses a suggestion from before their move, and takes one from after it", () => {
    const m = new Moves();
    expect(m.allowsAi(undefined, 0)).toBe(true);
    m.person(1000);
    expect(m.allowsAi(undefined, 1100)).toBe(false);
    expect(m.allowsAi(1, 1100)).toBe(true);
    m.person(1200);
    expect(m.allowsAi(1, 1300)).toBe(false);
    expect(m.allowsAi(2, 1300)).toBe(true);
  });

  it("never silences the AI for longer than the hold, should the engine not hear of it", () => {
    const m = new Moves();
    m.person(1000);
    expect(m.allowsAi(undefined, 1000 + PERSON_HOLD_MS - 1)).toBe(false);
    expect(m.allowsAi(undefined, 1000 + PERSON_HOLD_MS)).toBe(true);
  });
});

describe("a leader's command", () => {
  it("counts once, and not when it comes late", () => {
    const c = new Commands();
    expect(c.take({ id: "a", at: 1000 }, 1200)).toBe("do");
    expect(c.take({ id: "a", at: 1000 }, 1300)).toBe("repeat");
    expect(c.take({ id: "b", at: 1000 }, 1001 + LATE_MS)).toBe("late");
  });

  it("from an older page, always counts", () => {
    const c = new Commands();
    expect([c.take({}, 1), c.take({}, 1)]).toEqual(["do", "do"]);
  });

  it("is called failed only after it could still land", () => {
    expect(TAP_WAIT_MS).toBeGreaterThan(LATE_MS);
  });
});

describe("the slides computer's clock", () => {
  it("is the quickest answer's of the last minute", () => {
    const c = new HostClock();
    c.heard(0, 52_000, 4000);
    expect(c.at(0)).toBe(50_000);
    c.heard(1000, 51_100, 1200);
    expect(c.at(2000)).toBe(52_000);
    c.heard(3000, 53_900, 3900);
    expect(c.at(2000)).toBe(52_000);
    c.heard(5000, 55_010, 5020);
    expect(c.at(5000)).toBe(55_000);
    c.heard(70_000, 125_100, 70_200);
    expect(c.at(70_000)).toBe(125_000);
  });
});

it("an older snapshot is only older within one service", () => {
  expect(isOlder({ service: "a", n: 2 }, { service: "a", n: 3 })).toBe(true);
  expect(isOlder({ service: "a", n: 3 }, { service: "a", n: 3 })).toBe(false);
  expect(isOlder({ service: "b", n: 1 }, { service: "a", n: 3 })).toBe(false);
  expect(isOlder({}, { service: "a", n: 3 })).toBe(false);
});
