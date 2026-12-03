/**
 * The organization's AI allowance, as Settings → AI shows it. Spoken requests
 * and chord suggestions run only through it (Groq keys of one's own were
 * dropped 2026-12-03).
 */

import { useEffect, useState } from "react";

import { hostedAiStatus } from "@/lib/tauri";

/** Whose AI allowance this computer uses (signed in to an organization),
 * or null. Read again now and then: the key arrives within a minute of
 * signing in. */
export function useOrgAllowance(): string | null {
  const [allowanceOf, setAllowanceOf] = useState<string | null>(null);
  useEffect(() => {
    const read = () =>
      hostedAiStatus().then(
        (s) => setAllowanceOf(s.org_name),
        () => undefined,
      );
    void read();
    const timer = setInterval(read, 15_000);
    return () => clearInterval(timer);
  }, []);
  return allowanceOf;
}
