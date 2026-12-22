import { useEffect, useState } from "react";

/**
 * Ask the browser to keep the screen on. Only works over HTTPS or localhost,
 * which a LAN address isn't — so on most devices this quietly fails and the
 * page shows a hint instead. Re-requested whenever the page comes back.
 */
export function useWakeLock(on = true): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void>; addEventListener: (e: string, f: () => void) => void }> };
    };
    if (!on || !nav.wakeLock) return;
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const request = async () => {
      try {
        const l = await nav.wakeLock!.request("screen");
        if (cancelled) return void l.release();
        lock = l;
        setHeld(true);
        l.addEventListener("release", () => setHeld(false));
      } catch {
        setHeld(false);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void request();
    };
    void request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [on]);
  return held;
}
