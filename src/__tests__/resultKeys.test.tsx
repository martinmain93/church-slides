import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resultKeys } from "@/lib/resultKeys";

describe("arrows through search results", () => {
  let rects: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  });
  afterEach(() => rects.mockRestore());

  function page() {
    return render(
      <div onKeyDown={resultKeys}>
        <input data-page-search aria-label="Search" />
        <button data-result>One</button>
        <button data-result disabled>Two</button>
        <button data-result>Three</button>
      </div>,
    );
  }

  it("↓ goes from the box into the results, skipping disabled ones; ↑ comes back", () => {
    const { getByLabelText, getByText } = page();
    const box = getByLabelText("Search");
    box.focus();
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(document.activeElement).toBe(getByText("One"));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(getByText("Three"));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" }); // end: stays
    expect(document.activeElement).toBe(getByText("Three"));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(box);
  });

  it("leaves arrows with a modifier alone (selecting text)", () => {
    const { getByLabelText } = page();
    const box = getByLabelText("Search");
    box.focus();
    fireEvent.keyDown(box, { key: "ArrowDown", shiftKey: true });
    expect(document.activeElement).toBe(box);
  });
});
