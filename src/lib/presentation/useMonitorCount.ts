/** How many displays are connected, kept up to date: a projector is often
 * plugged in, or back in, after the screen that asks has opened. */

import { useEffect, useState } from "react";

import { monitorCount } from "@/lib/presentation/projection";

const CHECK_EVERY_MS = 3000;

/** `null` until the first answer. */
export function useMonitorCount(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let gone = false;
    const check = () => void monitorCount().then((n) => !gone && setCount(n));
    check();
    const id = window.setInterval(check, CHECK_EVERY_MS);
    return () => {
      gone = true;
      window.clearInterval(id);
    };
  }, []);
  return count;
}
