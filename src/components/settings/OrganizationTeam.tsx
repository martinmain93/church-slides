import { useEffect, useRef, useState } from "react";

import { BandLinkMaker } from "@/components/band/BandLinkMaker";
import { Button } from "@/components/ui/button";
import { ASSIGNABLE_ROLES, canManageBandLinks, canManageTeam, roleHint, roleLabel, type Role } from "@/core/roles";
import type { Member, OrgApi, PendingMember } from "@/lib/account/orgApi";
import { useConfirm } from "@/lib/confirm";
import { useToast } from "@/lib/toast";

/** Finger-sized on a phone (the web app). */
const selectClass = "h-8 max-sm:h-11 rounded-md border border-transparent bg-foreground/[0.06] px-2 text-sm";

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
  // Added by email, not signed in yet. Null until known.
  const [pending, setPending] = useState<PendingMember[] | null>(null);
  /** Couldn't be asked: people can still be added, and it's asked again. */
  const [missed, setMissed] = useState(false);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("member");
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (err: unknown) => toast.error(err instanceof Error ? err.message : String(err));

  useEffect(() => {
    let live = true;
    api.listMembers(membership.orgId).then((r) => live && setMembers(r.members), fail);
    setPending(null);
    setMissed(false);
    if (manage) {
      api.listPendingMembers(membership.orgId).then(
        (r) => live && setPending(r.pending),
        () => {
          if (!live) return;
          setPending([]);
          setMissed(true);
        },
      );
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the organization changes
  }, [membership.orgId, manage]);

  // Watching for someone to join: look again on coming back, and meanwhile.
  const expecting = missed || (pending?.length ?? 0) > 0;
  useEffect(() => {
    if (!expecting) return;
    let live = true;
    const look = () => {
      if (document.visibilityState === "hidden") return;
      void Promise.all([api.listMembers(membership.orgId), api.listPendingMembers(membership.orgId)]).then(
        ([m, p]) => {
          if (!live) return;
          setMembers(m.members);
          setPending(p.pending);
          setMissed(false);
        },
        () => undefined,
      );
    };
    const timer = setInterval(look, 30_000);
    window.addEventListener("focus", look);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", look);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `api` may change each render
  }, [expecting, membership.orgId]);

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

  /** What the last change said: the next one takes its place. */
  const said = useRef(0);
  const say = (message: string, undo?: () => void) => {
    toast.dismiss(said.current);
    said.current = toast.show(message, { variant: "success", ...(undo && { duration: 10_000, action: { label: "Undo", onClick: undo } }) });
  };

  /** Hold a place for an address, or change the role of one that has a place. */
  async function hold(address: string, role: Role, message: (p: PendingMember, changed: boolean) => string, typed = false) {
    setBusy(true);
    try {
      const { pending: held } = await api.addPendingMember(membership.orgId, address, role);
      const changed = !!pending?.some((x) => x.id === held.id);
      setPending((p) => {
        const all = p ?? [];
        return all.some((x) => x.id === held.id) ? all.map((x) => (x.id === held.id ? held : x)) : [...all, held];
      });
      if (typed) {
        setEmail("");
        // The next person starts from the least a role can do. (A link on
        // screen is for the role it was made with.)
        if (!inviteUrl) setInviteRole("member");
      }
      say(message(held, changed));
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const nowRole = (p: PendingMember) => `${p.email} will join as ${roleLabel(p.role).toLowerCase()}.`;
  const add = () =>
    hold(
      email,
      inviteRole,
      (p, changed) => (changed ? nowRole(p) : `Added. Tell them to sign in to Church Slides as ${p.email}: we don't send an email.`),
      true,
    );

  async function withdraw(p: PendingMember) {
    setBusy(true);
    try {
      await api.removePendingMember(membership.orgId, p.id);
      setPending((all) => (all ?? []).filter((x) => x.id !== p.id));
      say(`Removed ${p.email}.`, () => void hold(p.email, p.role, () => `${p.email} is back on the list.`));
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
      title: `Remove ${m.email ?? m.displayName ?? "this person"} from ${membership.orgName}?`,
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
    <div className="space-y-3 rounded-md bg-foreground/[0.05] p-3">
      {members === null ? (
        <p className="text-xs text-muted-foreground">Loading the team…</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {members.map((m) => {
            const editable = manage && m.role !== "owner" && m.userId !== myUserId;
            return (
              <li key={m.userId} className="flex items-center justify-between gap-x-3 gap-y-1 max-sm:flex-wrap">
                <div className={`min-w-0 ${editable ? "max-sm:basis-full" : ""}`}>
                  <p className="truncate">
                    {m.displayName ?? m.email}
                    {m.userId === myUserId && <span className="text-muted-foreground"> (you)</span>}
                  </p>
                  {manage && m.displayName && m.email && <p className="truncate text-xs text-muted-foreground">{m.email}</p>}
                </div>
                {editable ? (
                  <div className="flex shrink-0 items-center gap-1 max-sm:w-full max-sm:justify-between">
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
            <li key={p.id} className="flex items-center justify-between gap-x-3 gap-y-1 max-sm:flex-wrap">
              <div className="min-w-0 max-sm:basis-full">
                <p className="truncate" title={p.email}>{p.email}</p>
                <p className="text-xs text-muted-foreground">Hasn&apos;t joined yet</p>
              </div>
              <div className="flex shrink-0 items-center gap-1 max-sm:w-full max-sm:justify-between">
                <select
                  aria-label={`Role for ${p.email}`}
                  value={p.role}
                  disabled={busy}
                  onChange={(e) => void hold(p.email, e.target.value as Role, nowRole)}
                  className={selectClass}
                >
                  {ASSIGNABLE_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {roleLabel(r)}
                    </option>
                  ))}
                </select>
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
                className="h-8 min-w-40 flex-1 max-sm:h-11 max-sm:basis-full rounded-md border border-transparent bg-foreground/[0.06] px-2 text-sm"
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
          <p className="text-xs text-muted-foreground" data-testid="role-hint">
            {roleLabel(inviteRole)}: {roleHint(inviteRole)}
          </p>
          {inviteUrl && (
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  aria-label="Invite link"
                  value={inviteUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="h-8 min-w-0 flex-1 rounded-md border border-transparent bg-foreground/[0.06] px-2 font-mono text-xs"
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
