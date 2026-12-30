/** A page turned by hand belongs to its song: the next one opens where it's sung. */

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { BandChartView } from "@/components/band/BandChartView";
import type { BandSong } from "@/lib/band/protocol";

const long = (id: string) =>
  ({
    itemId: id, songId: id, title: id, author: null, chart: null, transpose: 0,
    slides: [
      { section: { type: "other", number: 0 }, lyrics: "" },
      ...Array.from({ length: 8 }, (_, i) => ({
        section: { type: "verse", number: i + 1 },
        lyrics: Array.from({ length: 10 }, (_, j) => `${id} line ${i} ${j}`).join("\n"),
      })),
    ],
  }) as unknown as BandSong;

afterEach(() => vi.restoreAllMocks());

it("opens the next song on the page being sung after a page was turned by hand", () => {
  window.matchMedia = ((q: string) => ({ matches: q.includes("min-width: 700px"), addEventListener() {}, removeEventListener() {} })) as never;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(700);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const height = this.hasAttribute("data-size-line") || this.hasAttribute("data-size-head") ? 30 : 0;
    return { height, width: 300 } as DOMRect;
  });
  const songs = [long("a"), long("b")];
  const at = (songIdx: number) => <BandChartView songs={songs} songIdx={songIdx} slideIdx={6} prefsKey="t" />;
  const { rerender } = render(at(0));
  const page = screen.getByTestId("page-number").textContent;
  fireEvent.click(screen.getByTestId("turn-left"));
  expect(screen.getByTestId("page-number").textContent).not.toBe(page);
  rerender(at(1));
  expect(screen.getByTestId("page-number").textContent).toBe(page);
});
