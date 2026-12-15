/** The library a view works on: `useLibrary()` inside a `LibraryProvider`. */

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { ALL_PERMISSIONS, type Permissions } from "@/core/roles";

import type { LibrarySource } from "@/library/source";

const LibraryContext = createContext<LibrarySource | null>(null);

export function LibraryProvider({ source, children }: { source: LibrarySource; children: ReactNode }) {
  return <LibraryContext.Provider value={source}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): LibrarySource {
  const source = useContext(LibraryContext);
  if (!source) throw new Error("useLibrary() needs a LibraryProvider");
  return source;
}

/** The library, or null outside a `LibraryProvider` (a component that can
 * do without it, such as a key badge's history). */
export function useOptionalLibrary(): LibrarySource | null {
  return useContext(LibraryContext);
}

/** What the signed-in person may change in this library, kept current as
 * the library or the account changes. Everything until it's known: this
 * computer's own library, the usual case, allows it all. */
export function usePermissions(): Permissions {
  const library = useLibrary();
  const [permissions, setPermissions] = useState<Permissions>(ALL_PERMISSIONS);
  const version = useLibraryVersion();
  useEffect(() => {
    let live = true;
    library.getPermissions().then((p) => live && setPermissions(p), () => undefined);
    return () => {
      live = false;
    };
  }, [library, version]);
  return permissions;
}

/**
 * A number that moves on when the library changed elsewhere (another
 * device, an assistant): read again when it does. `extra` folds in a signal
 * of the app's own for the same change (the desktop's `reloadKey`), and a
 * burst of signals moves it once.
 */
export function useLibraryVersion(extra = 0): number {
  const library = useLibrary();
  const [changed, setChanged] = useState(0);
  useEffect(() => library.onChange(() => setChanged((n) => n + 1)), [library]);
  const value = extra + changed;
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), 50);
    return () => clearTimeout(t);
  }, [value]);
  return settled;
}
