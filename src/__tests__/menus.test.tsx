import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Menu, MenuItem, useContextMenu } from "@/components/ui/Menu";

afterEach(cleanup);

function Row({ onOpen, onDelete, live = false }: { onOpen: () => void; onDelete: () => void; live?: boolean }) {
  const ctx = useContextMenu(
    () => (
      <>
        <MenuItem onSelect={onOpen}>Open</MenuItem>
        <MenuItem onSelect={onDelete} destructive>
          Delete
        </MenuItem>
      </>
    ),
    { live },
  );
  return (
    <div>
      <button type="button" data-testid="row" onContextMenu={ctx.onContextMenu}>
        Row
      </button>
      <input aria-label="field" onContextMenu={ctx.onContextMenu} />
      {ctx.menu}
    </div>
  );
}

describe("a ⋯ menu from the keyboard", () => {
  function renderMenu(onPick = vi.fn()) {
    render(
      <Menu label="More">
        <MenuItem onSelect={onPick}>First</MenuItem>
        <MenuItem onSelect={vi.fn()} disabled>
          Off
        </MenuItem>
        <MenuItem onSelect={vi.fn()}>Last</MenuItem>
      </Menu>,
    );
    return screen.getByRole("button", { name: "More" });
  }

  it("moves focus in, steps with the arrows past a disabled item, and back out on Escape", () => {
    const trigger = renderMenu();
    trigger.focus();
    // A keyboard click has no click count.
    fireEvent.click(trigger, { detail: 0 });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "First" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Last" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "First" }));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Last" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("leaves focus alone when opened with the mouse", () => {
    const trigger = renderMenu();
    fireEvent.click(trigger, { detail: 1 });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(document.activeElement).not.toBe(screen.getByRole("menuitem", { name: "First" }));
  });

  it("swallows Escape, so a service underneath never sees it", () => {
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    const trigger = renderMenu();
    fireEvent.click(trigger, { detail: 1 });
    fireEvent.keyDown(document, { key: "Escape" });
    window.removeEventListener("keydown", seen);
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("a right-click menu", () => {
  it("opens at the pointer, and a choice closes it", () => {
    const onDelete = vi.fn();
    render(<Row onOpen={vi.fn()} onDelete={onDelete} />);
    fireEvent.contextMenu(screen.getByTestId("row"), { clientX: 30, clientY: 40 });
    const menu = screen.getByRole("menu");
    expect(menu.style.left).toBe("30px");
    expect(menu.style.top).toBe("40px");
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("from the menu key, focuses its first item", () => {
    render(<Row onOpen={vi.fn()} onDelete={vi.fn()} />);
    const row = screen.getByTestId("row");
    row.focus();
    fireEvent.contextMenu(row, { clientX: 0, clientY: 0 });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Open" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.activeElement).toBe(row);
  });

  it("leaves a text field's own menu alone", () => {
    render(<Row onOpen={vi.fn()} onDelete={vi.fn()} />);
    fireEvent.contextMenu(screen.getByRole("textbox", { name: "field" }), { clientX: 10, clientY: 10 });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("a right-click menu from the keyboard", () => {
  it("takes the arrow keys when opened with the mouse, not the list behind it", () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    render(<Row onOpen={vi.fn()} onDelete={vi.fn()} />);
    fireEvent.contextMenu(screen.getByTestId("row"), { clientX: 40, clientY: 50 });
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    window.removeEventListener("keydown", behind);
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Open" }));
    expect(behind).not.toHaveBeenCalled();
  });

  it("takes Delete and Enter while open, so they can't act on something else", () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    const onDelete = vi.fn();
    render(<Row onOpen={vi.fn()} onDelete={onDelete} />);
    fireEvent.contextMenu(screen.getByTestId("row"), { clientX: 40, clientY: 50 });
    fireEvent.keyDown(document.body, { key: "Delete" });
    window.removeEventListener("keydown", behind);
    expect(behind).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("on the live view, lets an arrow drive the service and closes", () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    render(<Row onOpen={vi.fn()} onDelete={vi.fn()} live />);
    fireEvent.contextMenu(screen.getByTestId("row"), { clientX: 40, clientY: 50 });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    window.removeEventListener("keydown", behind);
    expect(behind).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens on Shift+F10 for the focused row, with focus in the menu", () => {
    render(<Row onOpen={vi.fn()} onDelete={vi.fn()} />);
    const row = screen.getByTestId("row");
    row.focus();
    fireEvent.keyDown(row, { key: "F10", shiftKey: true });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Open" }));
  });
});
