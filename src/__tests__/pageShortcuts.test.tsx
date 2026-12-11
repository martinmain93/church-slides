import { act, render, screen } from "@testing-library/react";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { LiveKeysHelp } from "@/components/presentation/LiveKeysHelp";
import { onScreen, pageShortcut, usePageShortcuts } from "@/lib/pageShortcuts";

const k = (key: string, mods: Partial<{ meta: boolean; ctrl: boolean; shift: boolean; alt: boolean }> = {}) => ({
  key,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt,
});

describe("page shortcuts", () => {
  it("Cmd or Ctrl+F finds, Cmd or Ctrl+N is new, / finds only when not typing", () => {
    expect(pageShortcut(k("f", { meta: true }), false)).toBe("find");
    expect(pageShortcut(k("f", { ctrl: true }), true)).toBe("find");
    expect(pageShortcut(k("n", { meta: true }), false)).toBe("new");
    expect(pageShortcut(k("N", { ctrl: true }), false)).toBe("new");
    expect(pageShortcut(k("/"), false)).toBe("find");
    expect(pageShortcut(k("/"), true)).toBeNull();
    expect(pageShortcut(k("f"), false)).toBeNull();
    expect(pageShortcut(k("n", { meta: true, shift: true }), false)).toBeNull();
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

  it("focuses the page's search and presses its New button", () => {
    render(<Page />);
    const box = screen.getByLabelText("search");
    // jsdom has no layout: say the elements are on screen.
    for (const el of document.querySelectorAll<HTMLElement>("[data-page-search],[data-page-new]")) {
      el.getClientRects = () => [{}] as unknown as DOMRectList;
    }
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", metaKey: true }));
    });
    expect(document.activeElement).toBe(box);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true }));
    });
    expect(onNew).toHaveBeenCalledTimes(1);
  });
});

describe("the live key list", () => {
  it("? opens it; Escape closes only the list", () => {
    const later = vi.fn();
    window.addEventListener("keydown", later);
    render(<LiveKeysHelp />);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", shiftKey: true }));
    });
    expect(screen.getByTestId("live-keys-help")).toBeTruthy();
    expect(screen.getByText("Slide 1–9 of the song")).toBeTruthy();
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
    const root = path.resolve(__dirname, "../web");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = path.join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f)) files.push(p);
      }
    };
    walk(root);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/DebugPanel|usePageShortcuts|usePresentationKeymap|AppShell/);
    }
  });
});
