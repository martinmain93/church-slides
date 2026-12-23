/**
 * Which versions of the help the site has (docs/roadmap/HELP_DOCS.md,
 * "Versions"): one per 0.x. The newest is the articles in this checkout;
 * each earlier one is the articles at its last patch's tag.
 */

/** One version of the help, newest first in a list of them. */
export interface HelpVersion {
  /** "0.6" */
  name: string;
  /** The tag its articles come from, or null for this checkout's. */
  tag: string | null;
}

/** "0.6.2" is part of version "0.6". */
export function minorOf(version: string): string {
  return version.split(".").slice(0, 2).join(".");
}

function compare(a: number[], b: number[]): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
}

/** The versions to build. `hasHelp` says whether a tag has articles: releases
 * from before the help existed are left out. */
export function helpVersions(current: string, tags: string[], hasHelp: (tag: string) => boolean): HelpVersion[] {
  const now = current.split(".").map(Number);
  const newestPatch = new Map<string, { tag: string; at: number[] }>();
  for (const tag of tags) {
    const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
    if (!m) continue;
    const at = m.slice(1).map(Number);
    const name = `${at[0]}.${at[1]}`;
    // This version is the checkout's; a later one isn't out as far as it knows.
    if (name === minorOf(current) || compare(at, now) > 0) continue;
    const seen = newestPatch.get(name);
    if (!seen || compare(at, seen.at) > 0) newestPatch.set(name, { tag, at });
  }
  const earlier = [...newestPatch]
    .sort(([, a], [, b]) => compare(b.at, a.at))
    .filter(([, { tag }]) => hasHelp(tag))
    .map(([name, { tag }]) => ({ name, tag }));
  return [{ name: minorOf(current), tag: null }, ...earlier];
}
