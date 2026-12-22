/**
 * Opens an organization's library when Settings asks (`showTeamLibrary`), so
 * signing in is all it takes to see the team's services. In several
 * organizations, asks which. An owner whose organization has no songs yet is
 * offered this computer's instead.
 *
 * And goes back to this computer's own library when the person is no longer
 * in the open one's organization (`showOwnLibrary`).
 *
 * Held back during a service (libraries can't switch under it) and while
 * something's being edited; the request waits until then.
 */

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useConfirm } from "@/lib/confirm";
import { accountStatus } from "@/lib/account";
import { canMoveLibrary, moveLibraryInto, openLibrary } from "@/lib/tauri";
import { leaveOthersLibrary, moveOffer, movedMessage, openTeamLibrary, SHOW_OWN_LIBRARY, SHOW_TEAM_LIBRARY, type TeamOrg } from "@/lib/teamLibrary";
import { useToast } from "@/lib/toast";

export function TeamLibraryOpener({ held, onOpened }: { held: boolean; onOpened: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [orgs, setOrgs] = useState<TeamOrg[]>([]);
  const [left, setLeft] = useState<TeamOrg | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  // As they are now, for after a wait on the server: a service or an edit
  // may have started, or another request (or a sign-out) replaced this one.
  const heldNow = useRef(held);
  heldNow.current = held;
  const request = useRef(0);

  useEffect(() => {
    const onAsk = (e: Event) => {
      request.current++;
      setLeft(null);
      setOrgs((e as CustomEvent<TeamOrg[]>).detail);
    };
    const onLeft = (e: Event) => {
      request.current++;
      setOrgs([]);
      setLeft((e as CustomEvent<TeamOrg>).detail);
    };
    window.addEventListener(SHOW_TEAM_LIBRARY, onAsk);
    window.addEventListener(SHOW_OWN_LIBRARY, onLeft);
    return () => {
      window.removeEventListener(SHOW_TEAM_LIBRARY, onAsk);
      window.removeEventListener(SHOW_OWN_LIBRARY, onLeft);
    };
  }, []);

  function notNow() {
    setOrgs([]);
    void leaveOthersLibrary().catch(() => undefined);
  }

  async function show(org: TeamOrg) {
    const mine = request.current;
    /** Whether to carry on; if something's in the way now, asks again after it. */
    const clear = () => {
      if (request.current !== mine) return false;
      if (heldNow.current) setOrgs([org]);
      return !heldNow.current;
    };
    setOrgs([]);
    try {
      let message: string;
      const movable = await canMoveLibrary(org.orgId).catch(() => false);
      if (!clear()) return;
      if (movable) {
        const yes = await confirm(moveOffer(org.orgName));
        if (!clear()) return;
        if (!yes) return notNow();
        await moveLibraryInto(org.orgId);
        message = movedMessage(org.orgName);
      } else {
        message = await openTeamLibrary(org);
      }
      onOpened();
      toast.success(message);
    } catch (err) {
      toast.error(`Couldn't open ${org.orgName}'s library: ${err instanceof Error ? err.message : err}`);
      void leaveOthersLibrary().catch(() => undefined);
    }
  }

  async function backToOwn(from: TeamOrg) {
    const mine = request.current;
    // It may have waited: they can be back in it by now.
    const now = await accountStatus().catch(() => null);
    if (request.current !== mine || heldNow.current) return;
    setLeft(null);
    if (now?.memberships.some((m) => m.orgId === from.orgId)) return;
    try {
      await openLibrary("this-computer");
      onOpened();
      toast.show(`This computer no longer has access to ${from.orgName}. Showing its own library.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    if (left && !held) void backToOwn(left);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left, held]);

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
      onKeyDown={(e) => e.key === "Escape" && notNow()}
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
          <Button type="button" variant="ghost" size="sm" onClick={notNow}>
            Not now
          </Button>
        </div>
      </div>
    </div>
  );
}
