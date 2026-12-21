/**
 * Opens an organization's library when Settings asks (`showTeamLibrary`), so
 * signing in is all it takes to see the team's services. In several
 * organizations, asks which. An owner whose organization has no songs yet is
 * offered this computer's instead.
 *
 * Held back during a service (libraries can't switch under it) and while
 * something's being edited; the request waits until then.
 */

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useConfirm } from "@/lib/confirm";
import { canMoveLibrary, moveLibraryInto } from "@/lib/tauri";
import { moveOffer, movedMessage, openTeamLibrary, SHOW_TEAM_LIBRARY, type TeamOrg } from "@/lib/teamLibrary";
import { useToast } from "@/lib/toast";

export function TeamLibraryOpener({ held, onOpened }: { held: boolean; onOpened: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [orgs, setOrgs] = useState<TeamOrg[]>([]);
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onAsk = (e: Event) => setOrgs((e as CustomEvent<TeamOrg[]>).detail);
    window.addEventListener(SHOW_TEAM_LIBRARY, onAsk);
    return () => window.removeEventListener(SHOW_TEAM_LIBRARY, onAsk);
  }, []);

  async function show(org: TeamOrg) {
    setOrgs([]);
    try {
      let message: string;
      if (await canMoveLibrary(org.orgId).catch(() => false)) {
        if (!(await confirm(moveOffer(org.orgName)))) return;
        await moveLibraryInto(org.orgId);
        message = movedMessage(org.orgName);
      } else {
        message = await openTeamLibrary(org);
      }
      onOpened();
      toast.success(message);
    } catch (err) {
      toast.error(`Couldn't open ${org.orgName}'s library: ${err instanceof Error ? err.message : err}`);
    }
  }

  const only = orgs.length === 1 ? orgs[0]! : null;
  useEffect(() => {
    if (only && !held) void show(only);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [only, held]);

  const asking = orgs.length > 1 && !held;
  useEffect(() => {
    if (asking) first.current?.focus();
  }, [asking]);

  if (!asking) return null;
  return (
    <div
      className="fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="team-library-title"
      onKeyDown={(e) => e.key === "Escape" && setOrgs([])}
    >
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-5 text-foreground shadow-2xl">
        <h2 id="team-library-title" className="text-base font-semibold">
          Which library should this computer show?
        </h2>
        <div className="mt-4 flex flex-col gap-2">
          {orgs.map((o, i) => (
            <Button key={o.orgId} ref={i === 0 ? first : undefined} type="button" variant="outline" onClick={() => void show(o)}>
              <span className="truncate">{o.orgName}</span>
            </Button>
          ))}
        </div>
        <div className="mt-4 flex justify-end">
          <Button type="button" variant="ghost" size="sm" onClick={() => setOrgs([])}>
            Not now
          </Button>
        </div>
      </div>
    </div>
  );
}
