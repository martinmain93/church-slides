import { describe, expect, it } from "vitest";

import { hostedProblem, nextAsk } from "@/lib/hostedCheck";

const answered = (over: Partial<{ chat: string; speech: string; allowance: string }> = {}) => ({
  state: "answered" as const,
  org_name: "Grace Chapel",
  chat: "ok",
  speech: "ok",
  allowance: "ok",
  ...over,
});

describe("the check before a service", () => {
  it("says nothing when all's well, or when the computer doesn't use an organization's AI", () => {
    expect(hostedProblem(answered(), true)).toBeNull();
    expect(hostedProblem({ state: "not_used" }, true)).toBeNull();
    // An older server that can't answer: no alarm.
    expect(hostedProblem({ state: "unknown" }, true)).toBeNull();
    expect(hostedProblem(null, true)).toBeNull();
  });

  it("blocks the AI when it listens online and can't", () => {
    expect(hostedProblem({ state: "offline" }, true)?.blocking).toBe(true);
    expect(hostedProblem(answered({ speech: "used_up" }), true)).toMatchObject({ blocking: true, detail: expect.stringContaining("used up") });
    expect(hostedProblem(answered({ speech: "off" }), true)?.blocking).toBe(true);
  });

  it("only warns when the AI listens on this computer", () => {
    expect(hostedProblem({ state: "offline" }, false)).toMatchObject({ blocking: false });
    // Online listening doesn't matter to a computer that listens itself.
    expect(hostedProblem(answered({ speech: "not_on_plan" }), false)).toBeNull();
    expect(hostedProblem(answered({ chat: "failing" }), false)).toMatchObject({ blocking: false, detail: expect.stringContaining("Spoken requests") });
    expect(hostedProblem(answered({ allowance: "used_up" }), true)).toMatchObject({ blocking: false });
    // A server with no chat key: the silent switch-off this check is for.
    expect(hostedProblem(answered({ chat: "off" }), false)).toMatchObject({ blocking: false });
  });

  it("says nothing about spoken requests where they're turned off", () => {
    expect(hostedProblem(answered({ chat: "off" }), false, true)).toBeNull();
    expect(hostedProblem(answered({ allowance: "used_up" }), false, true)).toBeNull();
    expect(hostedProblem({ state: "offline" }, false, true)).toBeNull();
    // Listening online still needs the internet.
    expect(hostedProblem({ state: "offline" }, true, true)?.blocking).toBe(true);
  });

  it("asks again while it matters, and goes quiet when it doesn't", () => {
    expect(nextAsk({ state: "offline" }, 0)).toBe(30_000);
    // Long enough for a key that expired in sleep to be renewed (2 min after a failure).
    expect(nextAsk({ state: "unknown" }, 8)).toBe(30_000);
    expect(nextAsk({ state: "unknown" }, 9)).toBeNull();
    // A warning goes once it's fixed.
    expect(nextAsk(answered({ chat: "failing" }), 0)).toBe(120_000);
    expect(nextAsk(answered(), 0)).toBeNull();
    expect(nextAsk({ state: "not_used" }, 0)).toBeNull();
  });
});
