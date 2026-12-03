/**
 * The library search box's results, kept current as the query changes.
 *
 * Debounced (each search may ask the engine), and while the engine builds a
 * library's first index — seconds, once per install — the keyword results
 * show and the search re-asks until meaning results arrive.
 */

import { useEffect, useState } from "react";

import { smartSearch, type SearchDeps, type SmartResult } from "@/lib/smartSearch/search";
import type { ChartMeta } from "@/lib/smartSearch/musicalFit";
import { useLibrary } from "@/library/context";

const DEBOUNCE_MS = 150;
const INDEXING_RETRY_MS = 2000;

export function useSmartSearch(
  query: string,
  reloadKey: number,
): { result: SmartResult | null; error: string | null; stale: boolean } {
  const library = useLibrary();
  const [result, setResult] = useState<SmartResult | null>(null);
  // The query the result is for: until a new one's in, the old one shows.
  const [resultFor, setResultFor] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Key, tempo and time signature per song: read once, and again when the
  // library changes (a chart edited, songs imported).
  const [chartMeta, setChartMeta] = useState<Record<string, ChartMeta> | null>(null);
  useEffect(() => {
    let cancelled = false;
    library
      .listChartMeta()
      .then((m) => !cancelled && setChartMeta(m))
      .catch(() => !cancelled && setChartMeta({}));
    return () => {
      cancelled = true;
    };
  }, [library, reloadKey]);

  useEffect(() => {
    if (query.trim() === "") {
      setResult(null);
      setError(null);
      return;
    }
    if (chartMeta === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const deps: SearchDeps = {
      searchSongs: (q) => library.searchSongs(q),
      listSongs: () => library.listSongs(),
      chartMeta,
      listRecentServices: (n) => library.listRecentServices(n),
      semanticSearch: (texts, n) => library.searchByMeaning(texts, n),
    };
    const run = () => {
      smartSearch(query, deps)
        .then((r) => {
          if (cancelled) return;
          setResult(r);
          setResultFor(query);
          setError(null);
          if (r.meaning === "indexing") timer = setTimeout(run, INDEXING_RETRY_MS);
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : String(err));
          setResult(null);
        });
    };
    timer = setTimeout(run, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [library, query, chartMeta, reloadKey]);

  return { result, error, stale: query.trim() !== "" && resultFor !== query };
}
