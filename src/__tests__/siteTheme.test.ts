import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** site/theme.js: one light or dark choice for the website, the help and the web app. */
const script = readFileSync(path.resolve(__dirname, "../../site/theme.js"), "utf8");
const root = document.documentElement;

function open(address = "/", deviceDark = true) {
  history.replaceState(null, "", address);
  vi.stubGlobal("matchMedia", () => ({ matches: deviceDark, addEventListener: () => undefined }));
  // Every page runs its own copy; earlier ones' listeners mustn't answer too.
  const listeners: [EventTarget, string, EventListenerOrEventListenerObject][] = [];
  const add = vi.spyOn(document, "addEventListener").mockImplementation(function (type, fn) {
    listeners.push([document, type, fn]);
  });
  new Function(script)();
  add.mockRestore();
  const click = (el: Element) =>
    listeners.filter(([, t]) => t === "click").forEach(([, , fn]) => (fn as (e: unknown) => void)({ target: el }));
  return { click };
}

function element(html: string): Element {
  document.body.innerHTML = html;
  return document.body.firstElementChild!;
}

describe("light and dark", () => {
  beforeEach(() => localStorage.clear());

  it("follows the device until someone chooses", () => {
    open("/", false);
    expect(root.classList.contains("dark")).toBe(false);
    open("/", true);
    expect(root.dataset.theme).toBe("dark");
  });

  it("keeps a choice, and forgets it when it's what the device says", () => {
    const { click } = open("/", true);
    const button = element("<button data-theme-toggle><i></i></button>");
    click(button.firstElementChild!);
    expect(root.dataset.theme).toBe("light");
    open("/", true);
    expect(root.dataset.theme).toBe("light");
    click(button);
    expect(root.dataset.theme).toBe("dark");
    expect(localStorage.length).toBe(0);
  });

  it("takes the choice from the address, and cleans the address", () => {
    open("/songs?a=1&theme=light#x", true);
    expect(root.dataset.theme).toBe("light");
    expect(location.search + location.hash).toBe("?a=1#x");
    open("/?theme=auto", true);
    expect(root.dataset.theme).toBe("dark");
  });

  it("carries the choice only to our own other address", () => {
    const { click } = open("/?theme=light", true);
    const ours = element('<a href="http://localhost:9999/">Web app</a>') as HTMLAnchorElement;
    click(ours);
    expect(ours.href).toBe("http://localhost:9999/?theme=light");
    const other = element('<a href="https://example.com/">Elsewhere</a>') as HTMLAnchorElement;
    click(other);
    expect(other.href).toBe("https://example.com/");
  });

  it("fades the words in when the browser doesn't, but only between our own pages", () => {
    const from = (referrer: string, type = "navigate") => {
      vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
      vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type }] as unknown as PerformanceEntryList);
      root.classList.remove("cs-arrive");
      open("/", true);
      return root.classList.contains("cs-arrive");
    };
    expect(from(`${location.origin}/docs/`)).toBe(true);
    expect(from(`${location.origin}/docs/`, "reload")).toBe(false);
    expect(from("https://example.com/")).toBe(false);
    vi.restoreAllMocks();
  });

  it("holds a picture's place only while it's on its way", () => {
    document.body.innerHTML = '<main><img width="16" id="slow"><img width="16" id="here"></main>';
    const [slow, here] = [...document.querySelectorAll("img")];
    Object.defineProperty(slow, "complete", { value: false });
    Object.defineProperty(here, "complete", { value: true });
    const add = vi.spyOn(document, "addEventListener");
    new Function(script)();
    add.mock.calls.filter(([type]) => type === "DOMContentLoaded").forEach(([, fn]) => (fn as () => void)());
    expect([slow!.className, here!.className]).toEqual(["cs-loading", ""]);
    slow!.dispatchEvent(new Event("load"));
    expect(slow!.className).toBe("cs-loaded");
    add.mockRestore();
  });
});

describe("pressing something while the page fades in", () => {
  it("ends the fade and presses what was under it, once", async () => {
    // This copy's own listeners: the earlier tests' would answer an event too.
    const added = vi.spyOn(window, "addEventListener");
    open();
    const reveal = added.mock.calls.filter(([type]) => type === "pagereveal").map(([, fn]) => fn as (e: unknown) => void);
    added.mockRestore();
    const link = element("<a href='#there'><b>There</b></a>");
    const pressed = vi.fn((e: Event) => e.preventDefault());
    link.addEventListener("click", pressed);
    let end = () => undefined as void;
    const finished = new Promise<void>((done) => (end = done));
    const skipTransition = vi.fn(() => end());
    document.elementFromPoint = () => link.firstElementChild;
    reveal.forEach((fn) => fn({ viewTransition: { finished, skipTransition } }));
    // During the fade the browser says the page itself was pressed.
    root.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    root.dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true }));
    await finished;
    await Promise.resolve();
    expect(skipTransition).toHaveBeenCalled();
    expect(pressed).toHaveBeenCalledTimes(1);
    expect((pressed.mock.calls[0]![0] as MouseEvent).metaKey).toBe(true);
  });
});
