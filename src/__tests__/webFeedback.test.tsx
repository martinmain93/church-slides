import fs from "node:fs";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sendWebFeedback } from "@/lib/webFeedback";
import { JoinWithInvite } from "@/web/JoinWithInvite";

const feedback = { kind: "idea" as const, message: " More hymns ", contact: "", includeLog: false };
afterEach(() => vi.unstubAllGlobals());

describe("feedback from the web app", () => {
  it("sends the words, and a contact only if one is given", async () => {
    const post = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    vi.stubGlobal("fetch", post);
    await sendWebFeedback(feedback, "https://key@feedback.example/42");
    await sendWebFeedback({ ...feedback, contact: "a@church.example" }, "https://key@feedback.example/42");
    expect(post.mock.calls[0]![0]).toBe("https://feedback.example/api/42/envelope/?sentry_key=key&sentry_version=7");
    const event = (i: number) => JSON.parse(String(post.mock.calls[i]![1].body).split("\n")[2]!) as Record<string, unknown>;
    expect(event(0)).not.toHaveProperty("user");
    expect(event(0).contexts).toEqual({ feedback: { message: "More hymns", source: "web" } });
    expect(event(1).contexts).toMatchObject({ feedback: { contact_email: "a@church.example" } });
  });

  it("may leave the page: the web app's own security policy lets it through", () => {
    expect(fs.readFileSync("web/public/_headers", "utf8")).toMatch(/connect-src [^;]*https:\/\/\*\.ingest\.us\.sentry\.io/);
  });

  it("says so when it can't be sent", async () => {
    await expect(sendWebFeedback(feedback, "")).rejects.toThrow("can't send feedback itself");
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    await expect(sendWebFeedback(feedback, "https://key@feedback.example/42")).rejects.toThrow("Are you online?");
  });
});

describe("joining with an invite in the web app", () => {
  it("passes the link on, and shows why it didn't work", async () => {
    const onJoin = vi.fn(async () => Promise.reject(new Error("That invite doesn't work. Ask for a new one.")));
    render(<JoinWithInvite onJoin={onJoin} />);
    fireEvent.click(screen.getByText("Join with an invite"));
    fireEvent.change(screen.getByLabelText("Invite link"), { target: { value: " https://x.example/join#abc " } });
    fireEvent.click(screen.getByText("Join"));
    expect(await screen.findByRole("alert")).toHaveTextContent("That invite doesn't work");
    expect(onJoin).toHaveBeenCalledWith("https://x.example/join#abc");
    await waitFor(() => expect(screen.getByText("Join")).toBeEnabled());
  });
});
