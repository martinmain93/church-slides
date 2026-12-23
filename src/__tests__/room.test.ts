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

  it("asked for out loud, only a hand's move counts against it", () => {
    const m = new Moves();
    m.person(1000, "voice");
    expect(m.allowsVoice(undefined, 1100)).toBe(true);
    expect(m.allowsAi(undefined, 1100)).toBe(false);
    m.person(1200);
    m.person(1300, "voice");
    expect(m.allowsVoice(1, 1400)).toBe(false);
    expect(m.allowsVoice(2, 1400)).toBe(true);
    expect(m.allowsVoice(1, 1200 + PERSON_HOLD_MS)).toBe(true);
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
  it("is never taken for later than it is, however slow the answers", () => {
    const c = new HostClock();
    expect(c.at(0)).toBeUndefined();
    c.heard(50_000, 3000); // really 50 s ahead; the answer took 3 s to get here
    expect(c.at(3000)).toBe(50_000);
    c.heard(54_000, 4100);
    expect(c.at(5000)).toBe(54_900);
    c.heard(55_000, 8000);
    expect(c.at(5000)).toBe(54_900);
    c.heard(125_000, 75_200); // a minute on, it's learned afresh
    expect(c.at(76_000)).toBe(125_800);
  });
});

it("an older snapshot is only older within one service", () => {
  expect(isOlder({ service: "a", n: 2 }, { service: "a", n: 3 })).toBe(true);
  expect(isOlder({ service: "a", n: 3 }, { service: "a", n: 3 })).toBe(false);
  expect(isOlder({ service: "b", n: 1 }, { service: "a", n: 3 })).toBe(false);
  expect(isOlder({}, { service: "a", n: 3 })).toBe(false);
});
