import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PlatformProvider } from "@/components/platform";
import { FontPicker } from "@/components/presentation/FontPicker";
import { DEFAULT_LOOK, fontStack, normalizeLook } from "@/lib/look";

describe("the typeface dropdown", () => {
  it("shows the current face, and picks a bundled one", () => {
    const onPick = vi.fn();
    render(<FontPicker look={DEFAULT_LOOK} onPick={onPick} />);
    expect(screen.queryByRole("listbox")).toBeNull();
    act(() => screen.getByRole("button", { name: /Typeface: Match the theme/ }).click());
    act(() => screen.getByRole("option", { name: /Oswald/ }).click());
    expect(onPick).toHaveBeenCalledWith("oswald");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("lists, searches and picks this computer's fonts", async () => {
    const onPick = vi.fn();
    // the slides computer lists its fonts through the platform
    const listSystemFonts = async () => ["Avenir Next", "Helvetica Neue", "Menlo"];
    render(
      <PlatformProvider platform={{ listSystemFonts }}>
        <FontPicker look={DEFAULT_LOOK} onPick={onPick} />
      </PlatformProvider>,
    );
    act(() => screen.getByRole("button", { name: /Typeface/ }).click());
    await act(async () => screen.getByRole("button", { name: "Show all system fonts" }).click());
    expect(screen.getByText("3 fonts on this computer.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: /Search/ }), { target: { value: "neue" } });
    expect(screen.queryByRole("option", { name: "Menlo" })).toBeNull();
    act(() => screen.getByRole("option", { name: "Helvetica Neue" }).click());
    expect(onPick).toHaveBeenCalledWith("system:Helvetica Neue");
  });

  it("closes on Escape without letting it through", () => {
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    render(<FontPicker look={DEFAULT_LOOK} onPick={vi.fn()} />);
    act(() => screen.getByRole("button", { name: /Typeface/ }).click());
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    window.removeEventListener("keydown", outer);
  });
});

describe("system fonts in a look", () => {
  it("keeps one, draws it with the app's sans behind it, and strips anything unsafe", () => {
    expect(normalizeLook({ font: "system:Avenir Next" }).font).toBe("system:Avenir Next");
    expect(fontStack({ font: "system:Avenir Next", theme: "dark" })).toMatch(/^"Avenir Next", Inter,/);
    expect(fontStack({ font: 'system:Evil"; color: red', theme: "dark" })).toMatch(/^"Evil color: red", /);
    expect(normalizeLook({ font: "system:" }).font).toBe("auto");
    expect(normalizeLook({ font: `system:${"x".repeat(200)}` }).font).toBe("auto");
  });
});
