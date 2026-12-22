/**
 * Keeps this computer in step with the organizations its account is in, for
 * as long as the app runs, whichever page is open:
 *
 *  - signed in but in no organization, it looks again when the window comes
 *    back and every minute, so a computer someone just added shows their
 *    services by itself;
 *  - in one, it looks at the start and now and then, for an invitation to
 *    another;
 *  - once the open library's organization doesn't include the person signed
 *    in (taken out, or someone else signed in), it goes back to this
 *    computer's own.
 *
 * `TeamLibraryOpener` does the switching, when nothing is presented or edited.
 */

import { useEffect, useRef, useState } from "react";

import { ACCOUNT_EVENT, accountStatus, announceAccount, refreshAccount, type AccountNews, type AccountStatus } from "@/lib/account";
import type { Invitation } from "@/lib/account/orgApi";
import { showOwnLibrary, showTeamLibraryAfterSignIn } from "@/lib/teamLibrary";
import { listLibraries, type LibrarySyncStatus } from "@/lib/tauri";

export const WAITING_CHECK_MS = 60_000;
/** For someone already in an organization, coming back to the window. */
const RECHECK_MS = 10 * 60_000;

export interface AccountWatch {
  /** The address of someone signed in and in no organization yet, or null. */
  waiting: string | null;
  /** Organizations asking this person to join. */
  invitations: Invitation[];
}

export function useAccountWatch(sync: LibrarySyncStatus): AccountWatch {
  const known = useRef<AccountStatus | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    const settle = (now: AccountStatus, handled: boolean, starting = false) => {
      const before = known.current;
      known.current = now;
      setWaiting(now.signedIn && now.memberships.length === 0 ? (now.email ?? "your email address") : null);
      setInvitations((now.signedIn && now.invitations) || []);
      setSignedIn(now.signedIn);
      if (!now.signedIn) return;
      const same = before?.signedIn && before.userId === now.userId ? before : null;
      const lost = same?.memberships.some((b) => !now.memberships.some((m) => m.orgId === b.orgId));
      // Someone else signing in who has an organization is shown theirs (the
      // sign-in asks). Otherwise, look at what's open, not only at what was
      // lost: it may have gone while the app was closed.
      if (starting || lost || now.memberships.length === 0) {
        void listLibraries().then((all) => {
          const open = all.find((l) => l.open && l.kind === "organization");
          if (open && !now.memberships.some((m) => m.orgId === open.id)) showOwnLibrary({ orgId: open.id, orgName: open.name });
        }, () => undefined);
      }
      if (!same) return;
      const joined = now.memberships.some((m) => !same.memberships.some((b) => b.orgId === m.orgId));
      if (joined && !handled) void showTeamLibraryAfterSignIn(now.memberships);
    };
    const onNews = (e: Event) => {
      const { status, handled } = (e as CustomEvent<AccountNews>).detail;
      settle(status, handled);
    };
    window.addEventListener(ACCOUNT_EVENT, onNews);
    let live = true;
    accountStatus().then(
      (s) => {
        if (!live) return;
        // Told of something newer while asking: that stands.
        if (!known.current) settle(s, true, true);
        if (s.signedIn) check();
      },
      () => undefined,
    );
    return () => {
      live = false;
      window.removeEventListener(ACCOUNT_EVENT, onNews);
    };
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    let last = Date.now();
    const look = () => {
      last = Date.now();
      check();
    };
    const onFocus = () => {
      if (waiting || Date.now() - last >= RECHECK_MS) look();
    };
    const timer = waiting ? setInterval(look, WAITING_CHECK_MS) : undefined;
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [signedIn, waiting]);

  // Sync refused: this person may have been taken out of the organization.
  const refused = sync.state === "error" ? `${sync.org_id} ${sync.message}` : null;
  useEffect(() => {
    if (refused) check();
  }, [refused]);

  return { waiting, invitations };
}

/** Ask the server, and tell whoever's listening. Offline, nothing changes. */
function check(): void {
  refreshAccount().then((s) => announceAccount(s), () => undefined);
}
