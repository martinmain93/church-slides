/** Sync with ProPresenter: the checklist, and who changes the slides. */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { invoke, getSetlist } = vi.hoisted(() => ({ invoke: vi.fn(), getSetlist: vi.fn() }));
vi.mock("@/lib/invoke", () => ({ isInTauri: () => true, invoke }));
vi.mock("@/lib/tauri", () => ({ getSetlist }));

import { ProPresenterSyncDialog, SyncWithProPresenterButton } from "@/components/presentation/ProPresenterSync";
import { chooseEither, isEither, takeEither } from "@/lib/propresenter/setup";

const A = "Over the mountain the sun is rising";
const B = "Under the starlight the fields are sleeping";
const row = (id: string, title: string, words: string) => ({
  id,
  song: { id, title, body_text: `[Verse 1]\n${words}`, slide_order: null },
  slides_override: null,
});

let setup: Record<string, boolean>;
let playlist: unknown;
beforeEach(() => {
  vi.useFakeTimers();
  setup = { running: true, network: true, answering: true, projecting: true, projector: true };
  playlist = { id: "p", items: [{ index: 0, slides: [A] }], at: null };
  getSetlist.mockResolvedValue({ id: "s", name: "s", items: [row("a", "Sunrise", A), row("b", "Starlight", B)] });
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => (cmd === "propresenter_setup" ? setup : cmd === "propresenter_playlist" ? playlist : null));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  chooseEither("s", false);
});

const wait = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const states = () => screen.getAllByRole("listitem").map((li) => li.getAttribute("data-state"));
const open = async (either = false) => {
  const done = vi.fn();
  render(<ProPresenterSyncDialog setlistId="s" either={either} onDone={done} onClose={vi.fn()} />);
  await wait(10);
  return done;
};
const playlistReads = () => invoke.mock.calls.filter(([c]) => c === "propresenter_playlist").length;

it("ticks each line as it's set up, and says how to turn the network on", async () => {
  setup = { running: true, network: false, answering: false, projecting: false, projector: false };
  await open();
  expect(states()).toEqual(["done", "todo", "later", "todo"]);
  expect(screen.getByText(/turn on Enable Network/)).toBeTruthy();
  expect(screen.getByText(/Connect the projector/)).toBeTruthy();
  expect(screen.queryByText("Who changes the slides?")).toBeNull();
  setup = { running: true, network: true, answering: true, projecting: true, projector: true };
  await wait(1600);
  expect(states()).toEqual(["done", "done", "note", "done"]);
  expect(screen.getByText(/Not found: Starlight/)).toBeTruthy();
});

it("stops reading its playlist once every song is found", async () => {
  playlist = { id: "p", items: [{ index: 0, slides: [A] }, { index: 1, slides: [B] }], at: null };
  await open();
  expect(states()[2]).toBe("done");
  await wait(60_000);
  expect(playlistReads()).toBe(1);
});

it("leaves ProPresenter in charge unless either is picked", async () => {
  const done = await open();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(done).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByRole("radio", { name: /Either one/ }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(done).toHaveBeenLastCalledWith(true);
});

it("shows its button only while ProPresenter is open, asking it nothing", async () => {
  setup = { running: false };
  render(<SyncWithProPresenterButton setlistId="s" />);
  await wait(10);
  expect(screen.queryByTestId("pp-sync")).toBeNull();
  setup = { running: true };
  await wait(5100);
  expect(screen.getByTestId("pp-sync")).toBeTruthy();
  expect(invoke.mock.calls.every(([c, a]) => c === "propresenter_setup" && a.all === false)).toBe(true);
  setup = { running: true, network: true, answering: true, projecting: true, projector: true };
  fireEvent.click(screen.getByTestId("pp-sync"));
  await wait(10);
  fireEvent.click(screen.getByRole("radio", { name: /Either one/ }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.getByTestId("pp-sync").textContent).toBe("Will control ProPresenter");
});

it("keeps the choice for one start of that service", () => {
  chooseEither("s", true);
  expect(takeEither("other")).toBe(false);
  expect(isEither("s")).toBe(true);
  expect(takeEither("s")).toBe(true);
  expect(takeEither("s")).toBe(false);
});
