/**
 * Arrows through a search's results: ↓ from the search box goes to the first
 * result, ↑/↓ move between them, ↑ from the first goes back to the box. Enter
 * on a result is the button's own (it opens or adds it).
 *
 * Put `onKeyDown={resultKeys}` on an element holding the box
 * (`data-page-search` or `data-result-search`) and the result buttons
 * (`data-result`).
 */
import type { KeyboardEvent } from "react";

export function resultKeys(ev: KeyboardEvent<HTMLElement>): void {
  if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
  if (ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
  const root = ev.currentTarget;
  const stops = [
    ...root.querySelectorAll<HTMLElement>("[data-page-search], [data-result-search], [data-result]"),
  ].filter((el) => el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled);
  const at = stops.indexOf(document.activeElement as HTMLElement);
  if (at === -1) return;
  const next = ev.key === "ArrowDown" ? at + 1 : at - 1;
  if (next < 0 || next >= stops.length) return;
  ev.preventDefault();
  stops[next]!.focus();
  stops[next]!.scrollIntoView?.({ block: "nearest" });
}
