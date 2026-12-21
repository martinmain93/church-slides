/**
 * "Hope Church wants to add you": an organization added this person by email,
 * and they're already in one, so they're asked first. The same on the
 * desktop (Home, and Settings → Account) and in the web app.
 */
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { roleLabel, type Role } from "@/core/roles";
import type { Invitation } from "@/lib/account/orgApi";
import { useToast } from "@/lib/toast";

export function Invitations({
  invitations,
  onAnswer,
}: {
  invitations: Invitation[];
  /** Tell the server, then read the account again. Throws what to say. */
  onAnswer: (invitation: Invitation, join: boolean) => Promise<void>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (invitations.length === 0) return null;

  async function answer(invitation: Invitation, join: boolean) {
    setBusy(true);
    try {
      await onAnswer(invitation, join);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ul className="w-full space-y-2 text-left text-sm" aria-label="Invitations">
      {invitations.map((i) => (
        <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
          <p className="min-w-0 break-words">
            <span className="font-medium">{i.orgName}</span> wants to add you to its team as {roleLabel(i.role as Role).toLowerCase()}.
          </p>
          <div className="flex shrink-0 gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="max-sm:h-11"
              disabled={busy}
              aria-label={`No thanks, don't join ${i.orgName}`}
              onClick={() => void answer(i, false)}
            >
              No thanks
            </Button>
            <Button type="button" size="sm" className="max-sm:h-11" disabled={busy} aria-label={`Join ${i.orgName}`} onClick={() => void answer(i, true)}>
              Join
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
