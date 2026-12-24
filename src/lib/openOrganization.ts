/** The organization whose library is open on this computer, by name, or null
 * for the computer's own. For saying who else a change reaches. */

import { useEffect, useState } from "react";

import { listLibraries } from "@/lib/tauri";

export function useOpenOrganization(): string | null {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    listLibraries().then(
      (all) => {
        const open = all.find((l) => l.open);
        if (!gone) setName(open?.kind === "organization" ? open.name : null);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, []);
  return name;
}
