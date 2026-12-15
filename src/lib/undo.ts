/**
 * The page's undo (docs/done/UNDO.md): each change to a service or its
 * slides adds how to take it back, and Cmd/Ctrl+Z takes back the newest.
 * An "Undo" button on a toast runs the same entry, so the key and the button
 * never undo two different things.
 *
 * Entries belong to the screen that made them (`useUndo`) and go when it
 * closes: nothing can reach back into a service that's no longer on screen.
 * Typing in a field keeps the field's own undo (`toast.tsx` checks).
 */

import { useEffect, useMemo, useRef } from "react";

interface Entry {
  id: number;
  owner: object;
  undo: () => unknown;
  /** Called when the entry goes without being run (taken, expired, closed). */
  onGone?: () => void;
}

/** Enough for a long prep session; older changes fall off the end. */
const LIMIT = 50;

let entries: Entry[] = [];
let nextId = 1;

function add(owner: object, undo: () => unknown, onGone?: () => void): number {
  const id = nextId++;
  entries.push({ id, owner, undo, onGone });
  while (entries.length > LIMIT) entries.shift()?.onGone?.();
  return id;
}

/** Take back the change `id` (from its toast's button), if it's still there. */
export function runUndo(id: number): boolean {
  const e = entries.find((x) => x.id === id);
  if (!e) return false;
  entries = entries.filter((x) => x !== e);
  void e.undo();
  return true;
}

/** Cmd/Ctrl+Z: take back the newest change. False when there's none. */
export function runNewestUndo(): boolean {
  const e = entries.pop();
  if (!e) return false;
  e.onGone?.();
  void e.undo();
  return true;
}

/** Forget a change (its toast's Undo is no longer offered, say). */
export function dropUndo(id: number): void {
  entries = entries.filter((x) => x.id !== id);
}

/** How many changes can be taken back (for tests). */
export function undoCount(): number {
  return entries.length;
}

export interface UndoApi {
  /** Add how to take back a change just made. `onGone` runs if it's taken
   * by Cmd+Z instead of its button (to close that button's toast). */
  push: (undo: () => unknown, onGone?: () => void) => number;
}

/** This screen's undo: its entries go when it closes. */
export function useUndo(): UndoApi {
  const owner = useRef({}).current;
  useEffect(
    () => () => {
      for (const e of entries.filter((x) => x.owner === owner)) e.onGone?.();
      entries = entries.filter((x) => x.owner !== owner);
    },
    [owner],
  );
  return useMemo(() => ({ push: (undo, onGone) => add(owner, undo, onGone) }), [owner]);
}
