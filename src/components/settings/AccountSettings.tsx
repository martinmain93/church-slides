import { useCallback, useEffect, useState } from "react";

import { AssistantMemories, AssistantModelSetting, useAssistant } from "@/assistant/Assistant";
import { Invitations } from "@/components/Invitations";
import { OrganizationTeam } from "@/components/settings/OrganizationTeam";
import { Button } from "@/components/ui/button";
import {
  ACCOUNT_EVENT,
  acceptInvite,
  accountStatus,
  announceAccount,
  createOrganization,
  desktopOrgApi,
  refreshAccount,
  roleLabel,
  signIn,
  signOut,
  signOutEverywhere,
  type AccountNews,
  type AccountStatus,
} from "@/lib/account";
import { useConfirm } from "@/lib/confirm";
import { canMoveLibrary, librarySyncNow, listLibraries, moveLibraryInto, openLink } from "@/lib/tauri";
import { useLibraryChanged } from "@/lib/assistantConnect";
import { answerAndShow, movedMessage, moveOffer, showTeamLibrary, showTeamLibraryAfterSignIn, type TeamOrg } from "@/lib/teamLibrary";
import { PRIVACY_EMAIL } from "@/lib/usage";
import { useToast } from "@/lib/toast";

/** A one-line form that opens from a text button: "New organization",
 * "Join with an invite". */
function InlineForm({
  label,
  placeholder,
  submitLabel,
  busy,
  onSubmit,
}: {
  label: string;
  placeholder: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (value: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  if (!open) {
    return (
      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  }
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim()) return;
        void onSubmit(value.trim()).then((done) => {
          if (done) {
            setValue("");
            setOpen(false);
          }
        });
      }}
    >
      <input
        autoFocus
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm"
      />
      <Button type="submit" size="sm" disabled={busy || !value.trim()}>
        {submitLabel}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </form>
  );
}

/**
 * Settings → Account: sign in to a Church Slides server, or out, and the
 * organizations you're in. Optional: nothing else in the app depends on it.
 */
export function AccountSettings() {
  const toast = useToast();
  const confirm = useConfirm();
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState<null | "in" | "out" | "everywhere" | "org">(null);
  const [openOrg, setOpenOrg] = useState<string | null>(null);
  const assistant = useAssistant();
  // The organization whose library is open on this computer, to mark it.
  const [openLibrary, setOpenLibrary] = useState<string | null>(null);
  const loadOpenLibrary = useCallback(() => {
    listLibraries()
      .then((ls) => setOpenLibrary(ls.find((l) => l.open && l.kind === "organization")?.id ?? null))
      .catch(() => undefined);
  }, []);
  useEffect(loadOpenLibrary, [status, loadOpenLibrary]);
  useLibraryChanged(loadOpenLibrary);

  // Added to an organization, or taken out of one, while this page is open
  // (`useAccountWatch`, which also shows the right library).
  useEffect(() => {
    const onNews = (e: Event) => setStatus((e as CustomEvent<AccountNews>).detail.status);
    window.addEventListener(ACCOUNT_EVENT, onNews);
    return () => window.removeEventListener(ACCOUNT_EVENT, onNews);
  }, []);

  useEffect(() => {
    let live = true;
    accountStatus()
      .then((s) => {
        if (!live) return;
        setStatus(s);
        // Then check with the server, quietly: it may have signed this
        // computer out, or added an organization.
        if (s.signedIn) void refreshAccount().then((fresh) => announceAccount(fresh), () => {});
      })
      .catch(() => live && setUnavailable(true));
    return () => {
      live = false;
    };
  }, []);

  async function run(kind: "in" | "out" | "everywhere", action: () => Promise<AccountStatus>) {
    setBusy(kind);
    try {
      const s = await action();
      setStatus(s);
      announceAccount(s, true);
      // The sync line may still say signed out.
      if (s.signedIn) void librarySyncNow().catch(() => undefined);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  // Organizations this computer's songs could move into (its owner, songs
  // here, the organization's library still empty).
  const [movable, setMovable] = useState<string[]>([]);
  const owned = status?.memberships.filter((m) => m.role === "owner").map((m) => m.orgId).join(",") ?? "";
  useEffect(() => {
    let live = true;
    const ids = owned ? owned.split(",") : [];
    void Promise.all(ids.map((id) => canMoveLibrary(id).catch(() => false))).then(
      (ok) => live && setMovable(ids.filter((_, i) => ok[i])),
    );
    return () => {
      live = false;
    };
  }, [owned]);

  /** The one-time offer: this computer's library becomes the organization's. */
  async function offerMove(orgId: string, orgName: string) {
    if (!(await confirm(moveOffer(orgName)))) return;
    setBusy("org");
    try {
      await moveLibraryInto(orgId);
      setMovable((m) => m.filter((id) => id !== orgId));
      toast.success(movedMessage(orgName));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  /** Run a team action, then reload the account so the list is current. */
  async function orgAction<T>(action: () => Promise<T>, success?: (result: T) => string): Promise<boolean> {
    setBusy("org");
    try {
      const result = await action();
      if (success) toast.success(success(result));
      const fresh = await refreshAccount();
      setStatus(fresh);
      announceAccount(fresh, true);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(null);
    }
  }

  const joinForm = (
    <InlineForm
      label="Join with an invite"
      placeholder="Paste the invite link"
      submitLabel="Join"
      busy={busy !== null}
      onSubmit={async (link) => {
        if (!status?.signedIn) {
          // Sign in through the invite: no pilot passcode needed, and the
          // server adds them as they sign in.
          setBusy("in");
          try {
            const s = await signIn(link);
            setStatus(s);
            announceAccount(s, true);
            void showTeamLibraryAfterSignIn(s.memberships);
            return true;
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
            return false;
          } finally {
            setBusy(null);
          }
        }
        let org: TeamOrg | null = null;
        const done = await orgAction(
          async () => {
            const r = await acceptInvite(link);
            org = r.membership;
            return r;
          },
          (r) =>
            r.joined
              ? `Joined ${r.membership.orgName} as ${roleLabel(r.membership.role).toLowerCase()}.`
              : `You're already in ${r.membership.orgName}.`,
        );
        // Only now does this computer know it's in that organization.
        if (done && org) showTeamLibrary([org]);
        return done;
      }}
    />
  );

  async function signInHere() {
    await run("in", async () => {
      const s = await signIn();
      void showTeamLibraryAfterSignIn(s.memberships);
      return s;
    });
  }

  async function out() {
    showTeamLibrary([]);
    await run("out", signOut);
  }

  async function everywhere() {
    const ok = await confirm({
      title: "Sign out everywhere?",
      message: "Every computer, phone and app signed in to your account will be signed out, including this one.",
      confirmLabel: "Sign out everywhere",
      variant: "destructive",
    });
    if (!ok) return;
    showTeamLibrary([]);
    await run("everywhere", signOutEverywhere);
  }

  if (unavailable) return <div className="text-xs text-muted-foreground">Available in the desktop app.</div>;
  if (!status) return null;

  const server = status.serverIsDefault ? null : (
    <p className="text-xs text-muted-foreground">Server: {status.server}</p>
  );

  if (!status.signedIn) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            {busy === "in"
              ? "Finish signing in in your browser…"
              : "Sign in to work with your team's library and live set."}
          </p>
          <Button type="button" size="sm" disabled={busy !== null} onClick={() => void signInHere()}>
            {busy === "in" ? "Waiting…" : "Sign in"}
          </Button>
        </div>
        {/* Sign-in asks for a pilot passcode: say how to get one. */}
        <p className="text-xs text-muted-foreground" data-testid="account-pilot-hint">
          Accounts are being tried with a few churches.{" "}
          <button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
            onClick={() => void openLink(`mailto:${PRIVACY_EMAIL}?subject=${encodeURIComponent("Church Slides accounts")}`).catch(() => undefined)}
          >
            Ask us to join
          </button>
          , or ask your team to add your email address, then sign in.
        </p>
        {joinForm}
        {server}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm">
          Signed in as <span className="font-medium">{status.displayName ?? status.email}</span>
        </p>
        {status.displayName && <p className="text-xs text-muted-foreground">{status.email}</p>}
      </div>
      <Invitations invitations={status.invitations ?? []} onAnswer={answerAndShow} />
      {status.memberships.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          You&apos;re not in an organization yet. Ask an owner or admin to add {status.email ?? "you"} to theirs.
        </p>
      ) : (
        <ul className="space-y-2 text-sm">
          {status.memberships.map((m) => (
            <li key={m.orgId} className="space-y-2">
              <div className="flex items-center justify-between gap-4">
                <span>
                  {m.orgName}
                  {m.orgId === openLibrary && <span className="ml-2 text-xs text-muted-foreground">open on this computer</span>}
                </span>
                <span className="flex items-center gap-2">
                  {movable.includes(m.orgId) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => void offerMove(m.orgId, m.orgName)}
                    >
                      Use this computer&rsquo;s songs
                    </Button>
                  )}
                  <span className="text-muted-foreground">{roleLabel(m.role)}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-expanded={openOrg === m.orgId}
                    onClick={() => setOpenOrg(openOrg === m.orgId ? null : m.orgId)}
                  >
                    Team
                  </Button>
                </span>
              </div>
              {openOrg === m.orgId && (
                <OrganizationTeam
                  api={desktopOrgApi}
                  membership={m}
                  myUserId={status.userId}
                  onLeft={() => {
                    setOpenOrg(null);
                    void refreshAccount().then((fresh) => announceAccount(fresh), () => {});
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-1">
        <InlineForm
          label="New organization"
          placeholder="Name, e.g. Grace Chapel"
          submitLabel="Create"
          busy={busy !== null}
          onSubmit={async (name) => {
            let made: { id: string; name: string } | null = null;
            const done = await orgAction(async () => {
              made = (await createOrganization(name)).org;
            });
            // Shown now; on a computer with songs, they're offered to it once.
            const org = made as { id: string; name: string } | null;
            if (done && org) showTeamLibrary([{ orgId: org.id, orgName: org.name }]);
            return done;
          }}
        />
        {joinForm}
      </div>
      {server}
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void out()}>
          Sign out
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => void everywhere()}>
          Sign out everywhere
        </Button>
      </div>
      {assistant.available && (
        <div className="flex flex-col gap-4 border-t border-border pt-4">
          <AssistantModelSetting />
          <AssistantMemories />
        </div>
      )}
    </div>
  );
}
