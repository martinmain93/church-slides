import { cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { useGlide, type Glide } from "@/lib/practice/useGlide";
import { pinchedScale, swiped, useChartGestures, type ChartGestures } from "@/lib/band/chartGestures";

afterEach(cleanup);

const swipe = { x: -120, y: 10, ms: 200, startX: 200, width: 390 };

test("a finger across goes on to the left and back to the right", () => {
  expect(swiped(swipe)).toBe(1);
  expect(swiped({ ...swipe, x: 120 })).toBe(-1);
});

test("a scroll, a nudge, a slow drag and a swipe from the edge aren't swipes", () => {
  expect(swiped({ ...swipe, y: 80 })).toBeNull();
  expect(swiped({ ...swipe, x: -40 })).toBeNull();
  expect(swiped({ ...swipe, ms: 1_500 })).toBeNull();
  expect(swiped({ ...swipe, startX: 5, x: 200 })).toBeNull();
  expect(swiped({ ...swipe, startX: 385 })).toBeNull();
});

test("a pinch changes the size in steps, and stops at the smallest and largest", () => {
  expect(pinchedScale(1, 100, 150)).toBe(1.5);
  expect(pinchedScale(1, 100, 101)).toBe(1);
  expect(pinchedScale(1, 100, 900)).toBe(2);
  expect(pinchedScale(1, 100, 10)).toBe(0.7);
});

function touch(el: Element, type: string, at: [number, number][], lifted: [number, number][] = []) {
  const points = (ps: [number, number][]) => ps.map(([clientX, clientY], identifier) => ({ clientX, clientY, identifier, target: el }));
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { touches: points(at), changedTouches: points(lifted.length ? lifted : at) });
  el.dispatchEvent(e);
  return e;
}

function Chart(p: Partial<ChartGestures> & { onScale: (n: number) => void }) {
  const ref = useRef<HTMLElement | null>(null);
  useChartGestures(ref, { scale: 1, ...p });
  return <main key={String(p.layout)} ref={ref} data-testid="chart" />;
}

test("one finger swipes, two size the text, and a pinch never ends as a swipe", () => {
  const onSwipe = vi.fn();
  const onScale = vi.fn();
  const el = render(<Chart onSwipe={onSwipe} onScale={onScale} />).getByTestId("chart");
  touch(el, "touchstart", [[300, 200]]);
  touch(el, "touchend", [], [[150, 205]]);
  expect(onSwipe.mock.calls).toEqual([[1]]);

  touch(el, "touchstart", [[300, 200]]);
  touch(el, "touchstart", [[300, 200], [200, 200]]);
  expect(touch(el, "touchmove", [[350, 200], [200, 200]]).defaultPrevented).toBe(true);
  expect(onScale).toHaveBeenLastCalledWith(1.5);
  touch(el, "touchend", [[350, 200]], [[200, 200]]);
  touch(el, "touchend", [], [[100, 200]]);
  expect(onSwipe).toHaveBeenCalledTimes(1);
});

test("a thumb holding the tablet outside the chart isn't part of a pinch", () => {
  const onSwipe = vi.fn();
  const onScale = vi.fn();
  const el = render(<Chart onSwipe={onSwipe} onScale={onScale} />).getByTestId("chart");
  const send = (type: string, x: number, on = true) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    const thumb = { clientX: 10, clientY: 10, target: document.body };
    const finger = { clientX: x, clientY: 200, target: el };
    Object.assign(e, { touches: on ? [thumb, finger] : [thumb], changedTouches: [finger] });
    el.dispatchEvent(e);
    return e;
  };
  send("touchstart", 300);
  expect(send("touchmove", 200).defaultPrevented).toBe(false);
  send("touchend", 150, false);
  expect(onScale).not.toHaveBeenCalled();
  expect(onSwipe.mock.calls).toEqual([[1]]);
});

test("a pinch while listening doesn't stop the page following, a scroll does", () => {
  const onHand = vi.fn();
  const track = { itemIdx: 0, word: 0, rateWps: 1, correction: 0, settleSeconds: 1, limit: 9, startedAt: 0 } as unknown as Glide["track"];
  function Listening() {
    const ref = useRef<HTMLElement | null>(null);
    useGlide(ref, { track, following: true, onHand, onReached: vi.fn() });
    return <main ref={ref} data-testid="chart" />;
  }
  const el = render(<Listening />).getByTestId("chart");
  touch(el, "touchmove", [[300, 200], [200, 200]]);
  expect(onHand).not.toHaveBeenCalled();
  touch(el, "touchmove", [[300, 200]]);
  expect(onHand).toHaveBeenCalled();
});

test("one finger alone never stops the scroll", () => {
  const el = render(<Chart onScale={vi.fn()} />).getByTestId("chart");
  touch(el, "touchstart", [[300, 200]]);
  expect(touch(el, "touchmove", [[300, 100]]).defaultPrevented).toBe(false);
});

test("where sizes look the same, a pinch starts from the first that doesn't", () => {
  const onScale = vi.fn();
  const el = render(<Chart onScale={onScale} reach={{ smaller: 0.8, larger: 1.5 }} />).getByTestId("chart");
  touch(el, "touchstart", [[300, 200], [200, 200]]);
  touch(el, "touchmove", [[302, 200], [200, 200]]);
  expect(onScale).not.toHaveBeenCalled(); // only resting
  touch(el, "touchmove", [[310, 200], [200, 200]]);
  expect(onScale).toHaveBeenLastCalledWith(1.65);
  touch(el, "touchmove", [[290, 200], [200, 200]]);
  expect(onScale).toHaveBeenLastCalledWith(0.7);
});

test("still hears touches when the layout changes under it", () => {
  const onSwipe = vi.fn();
  const { rerender, getByTestId } = render(<Chart onSwipe={onSwipe} onScale={vi.fn()} layout={false} />);
  rerender(<Chart onSwipe={onSwipe} onScale={vi.fn()} layout />);
  touch(getByTestId("chart"), "touchstart", [[300, 200]]);
  touch(getByTestId("chart"), "touchend", [], [[150, 205]]);
  expect(onSwipe).toHaveBeenCalledWith(1);
});
