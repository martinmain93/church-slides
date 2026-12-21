import { useEffect, useState } from "react";

import { BandLinkMaker } from "@/components/band/BandLinkMaker";
import { Button } from "@/components/ui/button";
import { ASSIGNABLE_ROLES, canManageBandLinks, canManageTeam, roleLabel, type Role } from "@/core/roles";
import type { Member, OrgApi, PendingMember } from "@/lib/account/orgApi";
import { useConfirm } from "@/lib/confirm";
import { useToast } from "@/lib/toast";

const selectClass = "h-8 rounded-md border border-border bg-background px-2 text-sm";

/**
 * One organization's team, opened from Settings → Account: who's in it and
 * their roles. Owners and admins also add people (by email, or with a link
 * anyone can use), change roles and
 * remove members; everyone else can leave.
 */
export function OrganizationTeam({
  membership,
  myUserId,
  onLeft,
  api,
}: {
  membership: { orgId: string; orgName: string; role: string };
  myUserId: string | null;
  onLeft: () => void;
  /** The organization calls, through this client's sign-in. */
  api: OrgApi;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const manage = canManageTeam(membership.role);
  const [members, setMembers] = useState<Member[] | null>(null);
  // Added by email, not signed in yet. Null until known, and on a server that
  // can't add by email: then only the link is offered.
  const [pending, setPending] = useState<PendingMember[] | null>(null);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("member");
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (err: unknown) => toast.error(err instanceof Error ? err.message : String(err));

  useEffect(() => {
    let live = true;
    api.listMembers(membership.orgId).then((r) => live && setMembers(r.members), fail);
    setPending(null);
    if (manage) api.listPendingMembers(membership.orgId).then((r) => live && setPending(r.pending), () => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the organization changes
  }, [membership.orgId, manage]);

  async function step(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      setMembers((await api.listMembers(membership.orgId)).members);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    setBusy(true);
    try {
      const { pending: added } = await api.addPendingMember(membership.orgId, email, inviteRole);
      setPending((p) => [...(p ?? []).filter((x) => x.id !== added.id), added]);
      setEmail("");
      toast.success(`Added. They join when they sign in as ${added.email}.`);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(p: PendingMember) {
    setBusy(true);
    try {
      await api.removePendingMember(membership.orgId, p.id);
      setPending((all) => (all ?? []).filter((x) => x.id !== p.id));
    } catch (err) {
      fail(err);
      // Most likely they just joined: show how things stand.
      api.listMembers(membership.orgId).then((r) => setMembers(r.members), () => undefined);
      api.listPendingMembers(membership.orgId).then((r) => setPending(r.pending), () => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function invite() {
    setBusy(true);
    try {
      setInviteUrl((await api.createInvite(membership.orgId, inviteRole)).url);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied.");
    } catch {
      toast.error("Couldn't copy — select the link and copy it instead.");
    }
  }

  async function remove(m: Member) {
    const ok = await confirm({
      title: `Remove ${m.displayName ?? m.email ?? "this person"}?`,
      message: `They'll no longer see ${membership.orgName}'s library or live set.`,
      confirmLabel: "Remove",
      variant: "destructive",
    });
    if (ok) await step(() => api.removeMember(membership.orgId, m.userId));
  }

  async function leave() {
    if (!myUserId) return;
    const ok = await confirm({
      title: `Leave ${membership.orgName}?`,
      message: "An owner or admin has to add you again before you can come back.",
      confirmLabel: "Leave",
      variant: "destructive",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.removeMember(membership.orgId, myUserId);
      onLeft();
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-border p-3">
      {members === null ? (
        <p className="text-xs text-muted-foreground">Loading the team…</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {members.map((m) => {
            const editable = manage && m.role !== "owner" && m.userId !== myUserId;
            return (
              <li key={m.userId} className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate">
                    {m.displayName ?? m.email}
                    {m.userId === myUserId && <span className="text-muted-foreground"> (you)</span>}
                  </p>
                  {manage && m.displayName && m.email && <p className="truncate text-xs text-muted-foreground">{m.email}</p>}
                </div>
                {editable ? (
                  <div className="flex shrink-0 items-center gap-1">
                    <select
                      aria-label={`Role for ${m.displayName ?? m.email}`}
                      value={m.role}
                      disabled={busy}
                      onChange={(e) => void step(() => api.setMemberRole(membership.orgId, m.userId, e.target.value as Role))}
                      className={selectClass}
                    >
                      {ASSIGNABLE_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {roleLabel(r)}
                        </option>
                      ))}
                    </select>
                    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void remove(m)}>
                      Remove
                    </Button>
                  </div>
                ) : (
                  <span className="shrink-0 text-muted-foreground">{roleLabel(m.role)}</span>
                )}
              </li>
            );
          })}
          {pending?.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate">{p.email}</p>
                <p className="text-xs text-muted-foreground">Joins when they sign in</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span className="text-muted-foreground">{roleLabel(p.role)}</span>
                <Button type="button" variant="ghost" size="sm" disabled={busy} aria-label={`Remove ${p.email}`} onClick={() => void withdraw(p)}>
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {manage && (
        <div className="space-y-2 border-t border-border pt-3">
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (email.trim()) void add();
            }}
          >
            {pending && (
              <input
                type="email"
                aria-label="Email to add"
                placeholder="Add someone by email"
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-8 min-w-40 flex-1 rounded-md border border-border bg-background px-2 text-sm"
              />
            )}
            <select
              aria-label="Role for new people"
              value={inviteRole}
              disabled={busy}
              onChange={(e) => {
                setInviteRole(e.target.value as Role);
                setInviteUrl(null);
              }}
              className={selectClass}
            >
              {ASSIGNABLE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {roleLabel(r)}
                </option>
              ))}
            </select>
            {pending && (
              <Button type="submit" size="sm" disabled={busy || !email.trim()}>
                Add
              </Button>
            )}
            <Button type="button" size="sm" variant={pending ? "ghost" : "outline"} disabled={busy} onClick={() => void invite()}>
              Invite with a link
            </Button>
          </form>
          {inviteUrl && (
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  aria-label="Invite link"
                  value={inviteUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-xs"
                />
                <Button type="button" size="sm" onClick={() => void copy(inviteUrl)}>
                  Copy
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Anyone with this link can join as {roleLabel(inviteRole).toLowerCase()} for the next 14 days.
              </p>
            </div>
          )}
        </div>
      )}

      {canManageBandLinks(membership.role) && (
        <div className="space-y-2 border-t border-border pt-3">
          <p className="text-xs text-muted-foreground">
            Band devices open a link once and follow every service from then on, from anywhere.
          </p>
          <BandLinkMaker orgId={membership.orgId} api={api} />
        </div>
      )}

      {membership.role !== "owner" && (
        <div className="border-t border-border pt-3">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void leave()}>
            Leave {membership.orgName}
          </Button>
        </div>
      )}
    </div>
  );
}
