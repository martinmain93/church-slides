import { act, render, screen } from "@testing-library/react";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { LiveKeysHelp } from "@/components/presentation/LiveKeysHelp";
import { IS_MAC, onScreen, pageCovered, pageShortcut, usePageShortcuts } from "@/lib/pageShortcuts";

const k = (key: string, mods: Partial<{ meta: boolean; ctrl: boolean; shift: boolean; alt: boolean }> = {}) => ({
  key,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt,
});

describe("page shortcuts", () => {
  it("Cmd on a Mac, Ctrl elsewhere; / finds only when not typing", () => {
    const mac = true;
    expect(pageShortcut(k("f", { meta: true }), false, mac)).toBe("find");
    expect(pageShortcut(k("n", { meta: true }), true, mac)).toBe("new");
    // Ctrl+F and Ctrl+N move the cursor in a Mac text field.
    expect(pageShortcut(k("f", { ctrl: true }), true, mac)).toBeNull();
    expect(pageShortcut(k("n", { ctrl: true }), false, mac)).toBeNull();
    expect(pageShortcut(k("f", { ctrl: true }), true, !mac)).toBe("find");
    expect(pageShortcut(k("N", { ctrl: true }), false, !mac)).toBe("new");
    expect(pageShortcut(k("n", { meta: true }), false, !mac)).toBeNull();
    expect(pageShortcut(k("/"), false, mac)).toBe("find");
    expect(pageShortcut(k("/"), true, mac)).toBeNull();
    expect(pageShortcut(k("f"), false, mac)).toBeNull();
    expect(pageShortcut(k("n", { meta: true, shift: true }), false, mac)).toBeNull();
  });

  it("a held key doesn't press New again", () => {
    expect(pageShortcut({ ...k("n", { meta: true }), repeat: true }, false, true)).toBeNull();
  });

  it("skips what isn't on screen or is disabled, and stands down under an import", () => {
    document.body.innerHTML = `<input id="a" data-page-search /><button id="b" data-page-new disabled></button><button id="c" data-page-new></button>`;
    const shown = (id: string) => {
      document.getElementById(id)!.getClientRects = () => [{}] as unknown as DOMRectList;
    };
    expect(onScreen("[data-page-search]")).toBeNull(); // no layout: not on screen
    shown("a");
    shown("b");
    shown("c");
    expect(onScreen("[data-page-search]")?.id).toBe("a");
    expect(onScreen("[data-page-new]")?.id).toBe("c"); // the disabled one is skipped
    document.body.insertAdjacentHTML("beforeend", `<div data-blocks-keys></div>`);
    expect(onScreen("[data-page-new]")).toBeNull();
    document.body.innerHTML = "";
  });

  it("Find opens a folded search, then puts the cursor in it", async () => {
    const rects = vi
      .spyOn(HTMLElement.prototype, "getClientRects")
      .mockReturnValue([{}] as unknown as DOMRectList);
    function Page() {
      usePageShortcuts();
      return null;
    }
    const { unmount } = render(<Page />);
    const opener = document.createElement("button");
    opener.setAttribute("data-page-search-opener", "");
    opener.onclick = () => document.body.insertAdjacentHTML("beforeend", `<input id="s" data-page-search />`);
    document.body.append(opener);
    const ev = new KeyboardEvent("keydown", { key: "f", metaKey: IS_MAC, ctrlKey: !IS_MAC, cancelable: true });
    act(() => {
      window.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(document.activeElement?.id).toBe("s");
    unmount();
    rects.mockRestore();
    document.body.innerHTML = "";
  });

  it("Find and New work on a non-Latin layout (by key position)", () => {
    const base = { metaKey: true, ctrlKey: false, shiftKey: false, altKey: false };
    expect(pageShortcut({ ...base, key: "а", code: "KeyF" }, false, true)).toBe("find");
    expect(pageShortcut({ ...base, key: "т", code: "KeyN" }, false, true)).toBe("new");
  });

  it("Cmd/Ctrl+F is kept from the webview even with no search on screen", () => {
    function Page() {
      usePageShortcuts();
      return null;
    }
    const { unmount } = render(<Page />);
    const ev = new KeyboardEvent("keydown", { key: "f", metaKey: IS_MAC, ctrlKey: !IS_MAC, cancelable: true });
    act(() => {
      window.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    unmount();
  });

  it("a search under Ask (open beside the page) isn't found", () => {
    document.body.innerHTML = `<input id="s" data-page-search /><div data-testid="assistant-panel"></div>`;
    const rect = (l: number, w: number) => ({ left: l, top: 0, right: l + w, bottom: 40, width: w, height: 40 }) as DOMRect;
    const s = document.getElementById("s")!;
    const ask = document.querySelector<HTMLElement>('[data-testid="assistant-panel"]')!;
    for (const el of [s, ask]) el.getClientRects = () => [{}] as unknown as DOMRectList;
    s.getBoundingClientRect = () => rect(900, 300);
    ask.getBoundingClientRect = () => rect(800, 400);
    expect(onScreen("[data-page-search]")).toBeNull();
    s.getBoundingClientRect = () => rect(100, 300);
    expect(onScreen("[data-page-search]")?.id).toBe("s");
    document.body.innerHTML = "";
  });

  it("an open ⋯ menu covers the page", () => {
    document.body.innerHTML = `<div role="menu"></div>`;
    expect(pageCovered()).toBe(true);
    document.body.innerHTML = "";
  });

  it("nothing is found behind an open dialog", () => {
    document.body.innerHTML = `<input data-page-search /><div aria-modal="true"></div>`;
    expect(onScreen("[data-page-search]")).toBeNull();
    document.body.innerHTML = "";
  });

  function Page() {
    usePageShortcuts();
    return (
      <div>
        <input aria-label="search" data-page-search />
        <button data-page-new onClick={onNew}>
          New
        </button>
      </div>
    );
  }
  const onNew = vi.fn();

  const mod = IS_MAC ? { metaKey: true } : { ctrlKey: true };
  const onLayout = () => {
    // jsdom has no layout: say the elements are on screen.
    for (const el of document.querySelectorAll<HTMLElement>("[data-page-search],[data-page-new]")) {
      el.getClientRects = () => [{}] as unknown as DOMRectList;
    }
  };

  it("focuses the page's search, Escape leaves it, and New is pressed", () => {
    const { unmount } = render(<Page />);
    onLayout();
    const box = screen.getByLabelText("search");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ...mod }));
    });
    expect(document.activeElement).toBe(box);
    act(() => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.activeElement).not.toBe(box);
    onNew.mockClear();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ...mod }));
    });
    expect(onNew).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("does nothing while typing in Ask", () => {
    const { unmount } = render(
      <>
        <Page />
        <section data-testid="assistant-panel">
          <textarea aria-label="ask" />
        </section>
      </>,
    );
    onLayout();
    onNew.mockClear();
    const ask = screen.getByLabelText("ask");
    act(() => {
      ask.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, ...mod }));
    });
    expect(onNew).not.toHaveBeenCalled();
    unmount();
  });
});

describe("the live key list", () => {
  it("takes every key while open, so nothing moves behind it", () => {
    const live = vi.fn();
    window.addEventListener("keydown", live);
    const { unmount } = render(<LiveKeysHelp />);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", shiftKey: true }));
    });
    live.mockClear();
    for (const key of ["3", "b", "ArrowRight"]) {
      act(() => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
    }
    expect(live).not.toHaveBeenCalled();
    expect(screen.getByTestId("live-keys-help")).toBeTruthy();
    window.removeEventListener("keydown", live);
    unmount();
  });

  it("doesn't open over another dialog, and lets Cmd keys through while open", () => {
    const { unmount } = render(<LiveKeysHelp />);
    const other = document.createElement("div");
    other.setAttribute("aria-modal", "true");
    document.body.append(other);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", shiftKey: true }));
    });
    expect(screen.queryByTestId("live-keys-help")).toBeNull();
    other.remove();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", shiftKey: true }));
    });
    const cmd = new KeyboardEvent("keydown", { key: "q", metaKey: true, cancelable: true });
    act(() => {
      window.dispatchEvent(cmd);
    });
    expect(cmd.defaultPrevented).toBe(false);
    unmount();
  });

  it("focus goes into the list and back to where it was", () => {
    const { unmount } = render(<LiveKeysHelp />);
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", shiftKey: true }));
    });
    expect(screen.getByTestId("live-keys-help").contains(document.activeElement)).toBe(true);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.activeElement).toBe(button);
    button.remove();
    unmount();
  });

  it("? opens it; Escape closes only the list", () => {
    const later = vi.fn();
    window.addEventListener("keydown", later);
    render(<LiveKeysHelp />);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", shiftKey: true }));
    });
    expect(screen.getByTestId("live-keys-help")).toBeTruthy();
    expect(screen.getByText("Slide 1–9 of the song (1 is its first words)")).toBeTruthy();
    later.mockClear();
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(screen.queryByTestId("live-keys-help")).toBeNull();
    expect(later).not.toHaveBeenCalled();
    window.removeEventListener("keydown", later);
  });
});

describe("the web app keeps the browser's keys", () => {
  it("never loads the desktop key handlers (Cmd+D, Cmd+F, Cmd+N stay the browser's)", () => {
    // The web app's own code: src/web and the web/ entry.
    const roots = [path.resolve(__dirname, "../web"), path.resolve(__dirname, "../../web")];
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        if (f === "dist" || f === "node_modules") continue;
        const p = path.join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f)) files.push(p);
      }
    };
    roots.forEach(walk);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/DebugPanel|usePageShortcuts|usePresentationKeymap|AppShell/);
    }
  });
});

describe("the key list's place", () => {
  it("is on the operator screen only, never on a one-screen service (the projector)", () => {
    const read = (f: string) => readFileSync(path.resolve(__dirname, "../components/presentation", f), "utf8");
    expect(read("OperatorView.tsx")).toMatch(/<LiveKeysHelp \/>/);
    expect(read("PresentationView.tsx")).not.toMatch(/LiveKeysHelp/);
  });
});
