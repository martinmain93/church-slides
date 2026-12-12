import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PresentationActions } from "@/lib/presentation/hook";
import { usePresentationKeymap } from "@/lib/presentation/usePresentationSession";

vi.mock("@/lib/presentation/fullscreen", () => ({
  isFullscreen: () => false,
  enterFullscreen: vi.fn(async () => {}),
  exitFullscreen: vi.fn(async () => {}),
  toggleFullscreen: vi.fn(async () => {}),
}));

function actions(): PresentationActions {
  return {
    nextSlide: vi.fn(),
    prevSlide: vi.fn(),
    nextSong: vi.fn(),
    prevSong: vi.fn(),
    jumpTo: vi.fn(),
    toggleBlank: vi.fn(),
    reset: vi.fn(),
  };
}

const press = (key: string, target: EventTarget = window) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

describe("live keys", () => {
  it("Escape never ends the service: no slide, song or blank action", () => {
    const a = actions();
    renderHook(() => usePresentationKeymap(a, { itemIdx: 2, slideCount: 5 }));
    press("Escape");
    for (const fn of Object.values(a)) expect(fn).not.toHaveBeenCalled();
  });

  it("a clicker moves the slides and blanks", () => {
    const a = actions();
    renderHook(() => usePresentationKeymap(a, { itemIdx: 2, slideCount: 5 }));
    press("PageDown");
    press(" ");
    press("PageUp");
    press(".");
    expect(a.nextSlide).toHaveBeenCalledTimes(2);
    expect(a.prevSlide).toHaveBeenCalledTimes(1);
    expect(a.toggleBlank).toHaveBeenCalledWith("black");
  });

  it("Home and End go to the song's first words (past its lead-in blank) and its last slide", () => {
    const a = actions();
    renderHook(() => usePresentationKeymap(a, { itemIdx: 2, slideCount: 5 }));
    press("Home");
    press("End");
    expect(a.jumpTo).toHaveBeenNthCalledWith(1, 2, 1);
    expect(a.jumpTo).toHaveBeenNthCalledWith(2, 2, 4);
  });

  it("Space presses a focused button and types in a field, without moving the slide", () => {
    const a = actions();
    renderHook(() => usePresentationKeymap(a, { itemIdx: 0, slideCount: 3 }));
    const button = document.createElement("button");
    const field = document.createElement("input");
    document.body.append(button, field);
    expect(press(" ", button)).toBe(true);
    expect(press(" ", field)).toBe(true);
    expect(a.nextSlide).not.toHaveBeenCalled();
    // PageDown from a focused button still moves on.
    press("PageDown", button);
    expect(a.nextSlide).toHaveBeenCalledTimes(1);
    button.remove();
    field.remove();
  });

  it("1–9 go to that slide of the song, counting from its first words", () => {
    const a = actions();
    renderHook(() => usePresentationKeymap(a, { itemIdx: 1, slideCount: 4 }));
    press("1");
    press("3");
    press("4"); // past the song's last slide: nothing
    expect(a.jumpTo).toHaveBeenNthCalledWith(1, 1, 1);
    expect(a.jumpTo).toHaveBeenNthCalledWith(2, 1, 3);
    expect(a.jumpTo).toHaveBeenCalledTimes(2);
  });

  it("a song with only its lead-in blank: numbers do nothing", () => {
    const a = actions();
    renderHook(() => usePresentationKeymap(a, { itemIdx: 0, slideCount: 1 }));
    press("1");
    expect(a.jumpTo).not.toHaveBeenCalled();
  });

  it("Escape asks the window to leave full screen (safe when it isn't)", async () => {
    const { exitFullscreen } = await import("@/lib/presentation/fullscreen");
    vi.mocked(exitFullscreen).mockClear();
    renderHook(() => usePresentationKeymap(actions(), { itemIdx: 0, slideCount: 3 }));
    press("Escape");
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it("in a reading, numbers do nothing (its slides are numbered by verse)", () => {
    const a = actions();
    renderHook(() => usePresentationKeymap(a, { itemIdx: 0, slideCount: 6, scripture: true }));
    press("3");
    expect(a.jumpTo).not.toHaveBeenCalled();
  });

  it("F5 goes back into full screen (a clicker's start/stop button)", async () => {
    const { enterFullscreen } = await import("@/lib/presentation/fullscreen");
    vi.mocked(enterFullscreen).mockClear();
    renderHook(() => usePresentationKeymap(actions(), { itemIdx: 0, slideCount: 3 }));
    press("F5");
    expect(enterFullscreen).toHaveBeenCalledTimes(1);
  });

  it("on the operator screen, F5 and Esc leave the laptop's window alone", async () => {
    const fs = await import("@/lib/presentation/fullscreen");
    vi.mocked(fs.enterFullscreen).mockClear();
    vi.mocked(fs.exitFullscreen).mockClear();
    renderHook(() => usePresentationKeymap(actions(), { itemIdx: 0, slideCount: 3, operator: true }));
    press("F5");
    press("Escape");
    expect(fs.enterFullscreen).not.toHaveBeenCalled();
    expect(fs.exitFullscreen).not.toHaveBeenCalled();
  });

  it("F5 never reaches the window, even from a field (it would reload on Windows)", () => {
    renderHook(() => usePresentationKeymap(actions(), { itemIdx: 0, slideCount: 3 }));
    const input = document.createElement("input");
    document.body.append(input);
    const ev = new KeyboardEvent("keydown", { key: "F5", bubbles: true, cancelable: true });
    input.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    input.remove();
  });

  it("while a dialog is open, the slides don't move", () => {
    const a = actions();
    renderHook(() => usePresentationKeymap(a, { itemIdx: 0, slideCount: 5 }));
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(dialog);
    press("3");
    press("ArrowRight");
    expect(a.jumpTo).not.toHaveBeenCalled();
    expect(a.nextSlide).not.toHaveBeenCalled();
    dialog.remove();
  });

  it("a number typed in a field stays in the field", () => {
    const a = actions();
    renderHook(() => usePresentationKeymap(a, { itemIdx: 0, slideCount: 5 }));
    const field = document.createElement("input");
    document.body.append(field);
    press("2", field);
    expect(a.jumpTo).not.toHaveBeenCalled();
    field.remove();
  });
});
