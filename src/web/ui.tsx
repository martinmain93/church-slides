/** Small pieces the web app's pages share. Phone first: 44px touch targets,
 * one column, 16px side insets, the main action at the top right. */

import { Component, useCallback, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

import { useLibrary, useLibraryVersion } from "@/library/context";
import { errorText } from "@/lib/errorText";
import type { LibrarySource } from "@/library/source";
import { cn } from "@/lib/utils";

/** Load something from the library, and again whenever it changes. A load
 * that finishes after a newer one started is dropped, and a failed one
 * shows as `error` rather than leaving the page blank. */
export function useLibraryData<T>(
  load: (lib: LibrarySource) => Promise<T>,
  deps: unknown[],
): { data: T | undefined; error: string | null; reload: () => void } {
  const lib = useLibrary();
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const latest = useRef(0);
  const reload = useCallback(() => {
    const n = ++latest.current;
    loadRef.current(lib).then(
      (d) => {
        if (n !== latest.current) return;
        setData(d);
        setError(null);
      },
      (err: unknown) => n === latest.current && setError(errorText(err)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lib, ...deps]);
  useEffect(() => {
    // Another page's data mustn't show while this one loads.
    setData(undefined);
  }, [lib, reload]);
  const version = useLibraryVersion();
  useEffect(() => reload(), [reload, version]);
  return { data, error, reload };
}

/** The page's name in the browser tab. */
export function useTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · Church Slides` : "Church Slides";
  }, [title]);
}

export const iconButtonClass =
  "flex size-11 shrink-0 items-center justify-center rounded-md text-foreground hover:bg-muted disabled:opacity-50";

export function PageHeader({
  title,
  back,
  action,
  wrap = false,
  below,
}: {
  title: ReactNode;
  back?: string;
  action?: ReactNode;
  /** Let a long title take two lines (detail pages) instead of cutting it. */
  wrap?: boolean;
  /** Something that stays with the header as the page scrolls (a search). */
  below?: ReactNode;
}) {
  return (
    <header className="sticky top-0 z-10 bg-background pt-[env(safe-area-inset-top)]">
      <div className={cn("flex min-h-14 items-center gap-1 py-1.5 pr-3", back ? "pl-1" : "pl-3 pt-3 sm:pl-6")}>
        {back && (
          <a href={back} className={iconButtonClass} aria-label="Back">
            <ArrowLeft className="size-5" />
          </a>
        )}
        <h1 className={cn("min-w-0 flex-1 font-semibold", back ? "text-lg leading-snug" : "py-1 text-2xl", wrap ? "line-clamp-2 break-words" : "truncate")}>{title}</h1>
        {action && <div className="flex shrink-0 items-center gap-1">{action}</div>}
      </div>
      {below && <div className="px-4 pb-3">{below}</div>}
    </header>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-6 py-10 text-center text-sm text-muted-foreground">{children}</div>;
}

/** A line saying what went wrong, at the top of a page. */
export function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <div className="mx-4 mt-3 rounded-md border border-red-400/40 bg-red-400/10 px-3 py-2 text-sm" role="alert">
      {children}
    </div>
  );
}

/** Keeps one broken page (a malformed chart from another device, say) from
 * blanking the whole app. */
export class PageBoundary extends Component<{ children: ReactNode; resetKey: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: Error, info: ErrorInfo) {
    console.error(err, info.componentStack);
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false });
  }
  render() {
    return this.state.failed ? <Empty>This page couldn&apos;t be shown. Go back and try another.</Empty> : this.props.children;
  }
}

