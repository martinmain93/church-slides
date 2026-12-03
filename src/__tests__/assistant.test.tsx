import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AskButton, AssistantModelSetting, AssistantProvider } from "@/assistant/Assistant";
import type { AiKey, AssistantBackend, ToolSpec } from "@/assistant/backend";
import { Conversation, linkFrom, type TurnHooks } from "@/assistant/conversation";
import { keyCache } from "@/assistant/keyCache";
import { assistantModel } from "@/assistant/models";
import { ApiError, type BrowserSession } from "@/lib/account/browserSignIn";
import { webAssistant } from "@/web/assistant";
import { importForAsk } from "@/assistant/attachments";
import { webLibrary } from "@/library/web";
import { LibraryProvider } from "@/library/context";
import type { LibrarySource } from "@/library/source";
import { memoryPersist } from "@/library/web/persist";
import { RecordStore } from "@/library/web/store";

const KEY: AiKey = { baseUrl: "https://api.example.test/ai/v1", key: "csa_test", expiresAt: Date.now() + 15 * 60_000 };

const TOOLS: ToolSpec[] = [
  { name: "list_setlists", title: "List setlists", description: "", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "create_setlist", title: "Create a setlist", description: "", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } },
  { name: "get_song", title: "Get a song", description: "", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "delete_song", title: "Delete a song", description: "", inputSchema: { type: "object" }, annotations: { destructiveHint: true } },
];

function backend(over: Partial<AssistantBackend> = {}): AssistantBackend & { call: ReturnType<typeof vi.fn> } {
  const call = vi.fn(async (name: string, args?: { id?: string }) => {
    if (name === "create_setlist") return { text: JSON.stringify({ id: "setlist_new1", name: "Sunday" }), isError: false };
    if (name === "get_song" && args?.id === "song_b") return { text: JSON.stringify({ id: "song_b", title: "Amazing Grace (My Chains)" }), isError: false };
    if (name === "get_song") return { text: JSON.stringify({ id: "song_a", title: "Amazing Grace" }), isError: false };
    return { text: "[]", isError: false };
  });
  return { key: async () => KEY, tools: async () => ({ tools: TOOLS, instructions: "Library tools." }), call, ...over } as never;
}

/** Claude's answers, in order; each request is kept for checking. */
let replies: unknown[] = [];
let requests: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];

const message = (msg: { content?: string | null; tool_calls?: unknown[] }, finish_reason = "stop") => ({
  id: "chatcmpl",
  object: "chat.completion",
  model: "Qwen/Qwen3.5-397B-A17B",
  choices: [{ index: 0, message: { role: "assistant", content: null, ...msg }, finish_reason }],
  usage: { prompt_tokens: 1, completion_tokens: 1 },
});
const toolUse = (name: string, input: object, id = `tu_${name}`) =>
  message({ tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(input) } }] }, "tool_calls");
const said = (text: string) => message({ content: text });

beforeEach(() => {
  replies = [];
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const req = new Request(url, init);
      requests.push({ url: req.url, headers: req.headers, body: JSON.parse(await req.text()) });
      const next = replies.shift();
      if (next instanceof Response) return next;
      return Response.json(next ?? said("Done."));
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const hooks = (over: Partial<TurnHooks> = {}): TurnHooks => ({ onStep: vi.fn(), confirm: vi.fn(async () => true), ...over });

describe("a conversation", () => {
  it("runs the tools Claude asks for, through the gateway, and reports what changed", async () => {
    const b = backend();
    const c = new Conversation(b, () => "Qwen/Qwen3.5-397B-A17B");
    replies = [toolUse("list_setlists", {}), toolUse("create_setlist", { name: "Sunday" }), said("I made Sunday's service.")];
    const h = hooks();
    const reply = await c.send("Make Sunday's service", { serviceId: "setlist_open" }, h);

    expect(reply).toBe("I made Sunday's service.");
    expect(b.call).toHaveBeenCalledWith("create_setlist", { name: "Sunday" });
    // Only changes are shown, with a link to what changed.
    expect(h.onStep).toHaveBeenCalledTimes(1);
    expect(h.onStep).toHaveBeenCalledWith({ title: "Made a service", name: "Sunday", link: { kind: "service", id: "setlist_new1" } });

    const first = requests[0]!;
    expect(first.url).toBe("https://api.example.test/ai/v1/chat/completions");
    expect(first.headers.get("authorization")).toBe("Bearer csa_test");
    expect(first.headers.get("x-church-slides-feature")).toBe("agent");
    expect(first.body.model).toBe("Qwen/Qwen3.5-397B-A17B");
    const asked = JSON.stringify(first.body.messages);
    expect(asked).toContain("setlist_open");
    expect(asked).toContain("Make Sunday's service");
    // The next round carries the tool's answer.
    expect(JSON.stringify(requests[1]!.body.messages)).toContain('"role":"tool"');
  });

  it("knows the services coming up, and thinks briefly", async () => {
    const c = new Conversation(backend(), () => "moonshotai/Kimi-K3.1-Pro");
    replies = [said("Sunday 6 Dec has six songs.")];
    await c.send("Tell me about this week's setlist", { upcoming: [{ id: "setlist_6dec", name: "Sunday 6 Dec", date: "2026-12-06" }] }, hooks());
    expect(JSON.stringify(requests[0]!.body.messages)).toContain("setlist_6dec, 2026-12-06, Sunday 6 Dec");
    // thinking was most of the wait: Kimi thinks a little, Qwen not at all
    expect(requests[0]!.body.reasoning_effort).toBe("low");
    await new Conversation(backend(), () => "Qwen/Qwen3.5-397B-A17B").send("Hi", {}, hooks());
    expect(requests[1]!.body.reasoning_effort).toBe("none");
  });

  it("asks before deleting, by name, and does nothing on no", async () => {
    const b = backend();
    const c = new Conversation(b, () => "moonshotai/Kimi-K3.1-Pro");
    replies = [toolUse("delete_song", { id: "song_a" }), said("Kept it.")];
    const confirm = vi.fn(async () => false);
    await c.send("Delete Amazing Grace", {}, hooks({ confirm }));
    expect(confirm).toHaveBeenCalledWith({ title: "Delete the song", name: "Amazing Grace" });
    expect(b.call).not.toHaveBeenCalledWith("delete_song", expect.anything());
    expect(JSON.stringify(requests[1]!.body.messages)).toContain("the person said no");
  });

  it("says what it's doing while a step runs", async () => {
    const c = new Conversation(backend(), () => "moonshotai/Kimi-K3.1-Pro");
    replies = [toolUse("list_setlists", {}), said("Two services.")];
    const onWorking = vi.fn();
    await c.send("What services are there?", {}, hooks({ onWorking }));
    expect(onWorking.mock.calls).toEqual([["Looking at services…"], [null]]);
  });

  it("asks before merging, naming the copy that goes and the one that stays", async () => {
    const b = backend();
    const c = new Conversation(b, () => "moonshotai/Kimi-K3.1-Pro");
    replies = [toolUse("merge_songs", { keep_id: "song_b", duplicate_id: "song_a" }), said("Merged.")];
    const confirm = vi.fn(async () => true);
    await c.send("Merge the two Amazing Graces", {}, hooks({ confirm }));
    expect(confirm).toHaveBeenCalledWith({ title: "Merge “Amazing Grace” into “Amazing Grace (My Chains)”", name: null });
    expect(b.call).toHaveBeenCalledWith("merge_songs", { keep_id: "song_b", duplicate_id: "song_a" });
  });

  it("gets a new key once if the old one ran out", async () => {
    const key = vi.fn(async () => KEY);
    const c = new Conversation(backend({ key }), () => "moonshotai/Kimi-K3.1-Pro");
    replies = [Response.json({ error: { code: "unauthorized", message: "This AI key isn't valid." } }, { status: 401 }), said("Hello.")];
    expect(await c.send("hi", {}, hooks())).toBe("Hello.");
    expect(key).toHaveBeenCalledTimes(2);
    // The second time asks for a new key, not the one that was refused.
    expect(key).toHaveBeenLastCalledWith(true);
  });

  it("stops at a delete question when stopped, without deleting", async () => {
    const b = backend();
    const c = new Conversation(b, () => "Qwen/Qwen3.5-397B-A17B");
    replies = [toolUse("delete_song", { id: "song_a" })];
    const stop = new AbortController();
    const asked = c.send("Delete Amazing Grace", {}, hooks({ signal: stop.signal, confirm: () => new Promise(() => undefined) }));
    await vi.waitFor(() => expect(b.call).toHaveBeenCalledWith("get_song", { id: "song_a" }));
    stop.abort();
    await expect(asked).rejects.toThrow();
    expect(b.call).not.toHaveBeenCalledWith("delete_song", expect.anything());
  });

  it("remembers what it did before a stop part way through its steps", async () => {
    const b = backend();
    const c = new Conversation(b, () => "Qwen/Qwen3.5-397B-A17B");
    replies = [
      message({ tool_calls: [
        { id: "tu_make", type: "function", function: { name: "create_setlist", arguments: JSON.stringify({ name: "Sunday" }) } },
        { id: "tu_edit", type: "function", function: { name: "update_song", arguments: JSON.stringify({ id: "song_a", title: "X" }) } },
      ] }, "tool_calls"),
    ];
    const stop = new AbortController();
    const real = b.call.getMockImplementation()!;
    // Stop pressed while the first step runs.
    b.call.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === "create_setlist") stop.abort();
      return real(name, args);
    });
    await expect(c.send("Make Sunday and rename Amazing Grace", {}, hooks({ signal: stop.signal }))).rejects.toThrow();
    expect(b.call).not.toHaveBeenCalledWith("update_song", expect.anything());
    b.call.mockImplementation(real);
    replies = [said("OK.")];
    await c.send("what did you do?", {}, hooks());
    const sent = JSON.stringify(requests.at(-1)!.body.messages);
    expect(sent).toContain("Make Sunday and rename Amazing Grace");
    expect(sent).toContain("tu_make");
    expect(sent).toContain("Not run: the person pressed Stop.");
  });

  it("keeps the history whole when a reply is cut off mid-call", async () => {
    const c = new Conversation(backend(), () => "Qwen/Qwen3.5-397B-A17B");
    replies = [message({ content: "Let me", tool_calls: [{ id: "tu_x", type: "function", function: { name: "list_setlists", arguments: "{}" } }] }, "length")];
    expect(await c.send("hi", {}, hooks())).toBe("Let me…");
    replies = [said("Hello.")];
    await c.send("again", {}, hooks());
    expect(JSON.stringify(requests.at(-1)!.body.messages)).not.toContain("tu_x");
  });

  it("takes one request at a time, and a fresh start during one stays fresh", async () => {
    const c = new Conversation(backend(), () => "Qwen/Qwen3.5-397B-A17B");
    let release: (r: Response) => void = () => undefined;
    replies = [new Promise<Response>((r) => (release = r)) as unknown as Response];
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      const req = new Request(url as string, init);
      requests.push({ url: req.url, headers: req.headers, body: JSON.parse(await req.text()) });
      return (replies.shift() as unknown as Promise<Response>);
    });
    const first = c.send("one", {}, hooks());
    await expect(c.send("two", {}, hooks())).rejects.toThrow("Still working");
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    c.reset();
    release(Response.json(said("Done one.")));
    await first;
    replies = [said("Fresh.")];
    await c.send("three", {}, hooks());
    const sent = JSON.stringify((requests.at(-1)!.body.messages as { role: string }[]).filter((m) => m.role !== "system"));
    expect(sent).toContain("three");
    expect(sent).not.toContain("\\n\\none\"");
  });

  it("says why, in the gateway's words, and forgets the failed request", async () => {
    const c = new Conversation(backend(), () => "Qwen/Qwen3.5-397B-A17B");
    replies = [Response.json({ error: { code: "rate_limited", message: "Today's assistant allowance is used up." } }, { status: 429 })];
    await expect(c.send("hi", {}, hooks())).rejects.toThrow("Today's assistant allowance is used up.");
    replies = [said("Hello.")];
    await c.send("hello", {}, hooks());
    expect(JSON.stringify(requests.at(-1)!.body.messages)).not.toContain('"hi"');
  });

  it("isn't available without a key", async () => {
    const c = new Conversation(backend({ key: async () => null }), () => "Qwen/Qwen3.5-397B-A17B");
    await expect(c.send("hi", {}, hooks())).rejects.toThrow("isn't available");
  });
});

describe("links to what changed", () => {
  it("point at the service for setlist tools, else the song", () => {
    expect(linkFrom("update_setlist", { id: "setlist_x" }, "{}")).toEqual({ kind: "service", id: "setlist_x" });
    expect(linkFrom("create_song", {}, JSON.stringify({ id: "song_y" }))).toEqual({ kind: "song", id: "song_y" });
    expect(linkFrom("add_text_to_setlist", { setlist_id: "setlist_z", text: "Welcome" }, "{}")).toEqual({ kind: "service", id: "setlist_z" });
    expect(linkFrom("delete_song", { id: "song_y" }, "{}")).toBeUndefined();
  });
});

describe("keys", () => {
  it("are kept until nearly out, and asked for once at a time", async () => {
    let n = 0;
    const get = keyCache(async () => ({ ...KEY, key: `k${++n}`, expiresAt: Date.now() + (n === 1 ? 60_000 : 15 * 60_000) }));
    const [a, b] = await Promise.all([get(), get()]);
    expect(a!.key).toBe("k1");
    expect(b!.key).toBe("k1");
    // k1 had a minute left: too little to use.
    expect((await get())!.key).toBe("k2");
    expect((await get())!.key).toBe("k2");
    // Refused: a new one, however long the old one had left.
    expect((await get(true))!.key).toBe("k3");
  });

  it("on the web: none without the assistant on the plan, or for a role that can't have one", async () => {
    const session = (answer: () => Promise<unknown>) => ({ api: vi.fn(answer) }) as unknown as BrowserSession;
    expect(await webAssistant(session(async () => ({ ...KEY, features: ["ai"] })), "o").key()).toBeNull();
    expect(await webAssistant(session(async () => ({ ...KEY, features: ["agent"] })), "o").key()).toMatchObject({ key: "csa_test" });
    const refused = session(() => Promise.reject(new ApiError("no", 403, "forbidden")));
    expect(await webAssistant(refused, "o").key()).toBeNull();
  });
});

/** The panel only reaches the library to import files. */
const stubLibrary = { onChange: () => () => undefined } as unknown as LibrarySource;

describe("the Ask panel", () => {
  function ui(b: AssistantBackend | null, onOpenLink = vi.fn()) {
    render(
      <LibraryProvider source={stubLibrary}>
        <AssistantProvider backend={b} where={{}} onOpenLink={onOpenLink}>
          <AskButton />
          <AssistantModelSetting />
        </AssistantProvider>
      </LibraryProvider>,
    );
    return onOpenLink;
  }

  it("isn't there without an assistant", async () => {
    ui(backend({ key: async () => null }));
    await act(async () => undefined);
    expect(screen.queryByTestId("ask-button")).toBeNull();
    expect(screen.queryByTestId("assistant-model")).toBeNull();
  });

  it("does what's asked and links to it", async () => {
    const open = ui(backend());
    fireEvent.click(await screen.findByTestId("ask-button"));
    replies = [toolUse("create_setlist", { name: "Sunday" }), said("I made Sunday's service.")];
    fireEvent.change(screen.getByTestId("assistant-input"), { target: { value: "Make Sunday's service" } });
    fireEvent.click(screen.getByTestId("assistant-send"));
    expect(await screen.findByText("I made Sunday's service.")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Made a service: Sunday"));
    expect(open).toHaveBeenCalledWith({ kind: "service", id: "setlist_new1" });
  });

  it("shows a list in its reply as bullets", async () => {
    ui(backend());
    fireEvent.click(await screen.findByTestId("ask-button"));
    replies = [said("Sunday has:\n- **Be Thou My Vision** in D\n- Amazing Grace in G")];
    fireEvent.change(screen.getByTestId("assistant-input"), { target: { value: "What's in Sunday?" } });
    fireEvent.click(screen.getByTestId("assistant-send"));
    const item = await screen.findByText("Be Thou My Vision in D");
    expect(item.tagName).toBe("LI");
    expect(screen.getByText("Amazing Grace in G").tagName).toBe("LI");
    expect(screen.getByText("Sunday has:")).toBeInTheDocument();
  });

  it("puts what's said into the box as it's heard, with the browser's own recognition", async () => {
    class Recognition {
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        started.push(this);
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    const started: Recognition[] = [];
    (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition = Recognition;
    try {
      ui(backend());
      fireEvent.click(await screen.findByTestId("ask-button"));
      fireEvent.click(screen.getByTestId("assistant-mic"));
      await vi.waitFor(() => expect(started).toHaveLength(1));
      const rec = started[0];
      act(() => rec!.onresult?.({ results: [Object.assign([{ transcript: "make Sunday" }], { isFinal: false })] }));
      expect(screen.getByTestId("assistant-input")).toHaveValue("make Sunday");
      act(() => rec!.onresult?.({ results: [Object.assign([{ transcript: "make Sunday's service" }], { isFinal: true })] }));
      await act(async () => rec!.onend?.());
      expect(screen.getByTestId("assistant-input")).toHaveValue("make Sunday's service");
    } finally {
      delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    }
  });

  it("asks before deleting, in the panel", async () => {
    const b = backend();
    ui(b);
    fireEvent.click(await screen.findByTestId("ask-button"));
    replies = [toolUse("delete_song", { id: "song_a" }), said("Deleted Amazing Grace.")];
    fireEvent.change(screen.getByTestId("assistant-input"), { target: { value: "Delete Amazing Grace" } });
    fireEvent.click(screen.getByTestId("assistant-send"));
    const card = await screen.findByTestId("assistant-confirm");
    expect(card).toHaveTextContent("Delete the song “Amazing Grace”? This can't be undone.");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(b.call).toHaveBeenCalledWith("delete_song", { id: "song_a" }));
    expect(await screen.findByText("Deleted Amazing Grace.")).toBeInTheDocument();
  });

  it("stops what it's doing when a service starts", async () => {
    const b = backend();
    const view = (held: boolean) => (
      <LibraryProvider source={stubLibrary}>
        <AssistantProvider backend={b} where={{}} onOpenLink={vi.fn()} held={held}>
          <AskButton />
        </AssistantProvider>
      </LibraryProvider>
    );
    const { rerender } = render(view(false));
    fireEvent.click(await screen.findByTestId("ask-button"));
    vi.mocked(fetch).mockImplementationOnce(
      (_url, init) =>
        new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError")))),
    );
    fireEvent.change(screen.getByTestId("assistant-input"), { target: { value: "Make Sunday's service" } });
    fireEvent.click(screen.getByTestId("assistant-send"));
    rerender(view(true));
    expect(screen.queryByTestId("assistant-panel")).toBeNull();
    rerender(view(false));
    expect(await screen.findByText("Stopped.")).toBeInTheDocument();
    expect(b.call).not.toHaveBeenCalled();
  });

  it("uses the model chosen in Account", async () => {
    ui(backend());
    fireEvent.change(await screen.findByTestId("assistant-model"), { target: { value: "moonshotai/Kimi-K3.1-Pro" } });
    expect(assistantModel()).toBe("moonshotai/Kimi-K3.1-Pro");
    fireEvent.click(screen.getByTestId("ask-button"));
    fireEvent.change(screen.getByTestId("assistant-input"), { target: { value: "hi" } });
    fireEvent.click(screen.getByTestId("assistant-send"));
    await screen.findByText("Done.");
    expect(requests[0]!.body.model).toBe("moonshotai/Kimi-K3.1-Pro");
  });
});

describe("song files handed to Ask", () => {
  it("are imported by the app, and the model is told what came in", async () => {
    const store = await RecordStore.open(memoryPersist());
    const lib = webLibrary(store, { changedHere: () => undefined, onChange: () => () => undefined });
    const existing = await lib.createSong({ title: "Amazing Grace", body_text: "[Verse 1]\nAmazing grace how sweet the sound" });
    // Public-domain words only.
    const grace = new File(["{title: Amazing Grace}\n{key: G}\n{start_of_verse}\n[G]Amazing grace how [C]sweet the sound\n{end_of_verse}\n"], "Amazing Grace-G.chopro");
    const holy = new File(["{title: Holy, Holy, Holy}\n{key: D}\n{start_of_verse}\n[D]Holy, holy, [A]holy\n{end_of_verse}\n"], "Holy Holy Holy-D.chopro");
    const { report, songIds } = await importForAsk(lib, [grace, holy]);
    expect(songIds).toContain(existing);
    expect(songIds).toHaveLength(2);
    expect(report).toContain('chords added to the library\'s "Amazing Grace"');
    expect(report).toMatch(/"Holy, Holy, Holy" — added as a new song \(song song_[\w]+\); key D; has chords/);
    expect((await lib.listSongs()).map((s) => s.title).sort()).toEqual(["Amazing Grace", "Holy, Holy, Holy"]);
  });
});
