/**
 * The web app: plan services and look after the organization's songs from
 * any device. Presenting stays on the slides computer
 * (docs/roadmap/WEB_AND_MOBILE.md).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays, Check, CircleHelp, Moon, Music, Sun, UserRound } from "lucide-react";

import { NotMemberError, SignedOutError, type Membership } from "@/lib/account/browserSignIn";
import { LibraryProvider } from "@/library/context";
import { webLibrary, type WebLibrary } from "@/library/web";
import { browserPersist, clearAllLibraries, libraryDbName, type Persist } from "@/library/web/persist";
import { RecordStore } from "@/library/web/store";
import { LibrarySync, type SyncStatus } from "@/library/web/sync";
import { go, href, useRoute, type Route } from "@/web/route";
import { returnAfterSignIn, startWebSignIn, WebSession } from "@/web/session";
import { OrganizationTeam } from "@/components/settings/OrganizationTeam";
import { JoinWithInvite } from "@/web/JoinWithInvite";
import { LiveNowBar, LivePage, useOrgLive } from "@/web/live";
import { webAssistant } from "@/web/assistant";
import { AskButton, AssistantMemories, AssistantProvider } from "@/assistant/Assistant";
import { tidyAskThreads } from "@/assistant/thread";
import { FeedbackForm } from "@/components/FeedbackForm";
import { sendWebFeedback } from "@/lib/webFeedback";
import { DeleteAllData } from "@/components/DeleteAllData";
import { setWebErrorReports, webErrorReportsAvailable, webErrorReportsOn } from "@/lib/webErrorReports";
import { helpUrl, PRIVACY_URL, SITE_URL } from "@/lib/siteLinks";
import { clearPageStorage } from "@/lib/wipe";
import { practiceSocketUrl } from "@/lib/band/memberSignIn";
import type { Whereabouts } from "@/assistant/conversation";
import { orgApi, type Invitation } from "@/lib/account/orgApi";
import { Invitations } from "@/components/Invitations";
import { ServicePage } from "@/web/pages/ServicePage";
import { ServicesPage } from "@/web/pages/ServicesPage";
import { SongEditorPage } from "@/web/pages/SongEditor";
import { SongPage } from "@/web/pages/SongPage";
import { SongsPage } from "@/web/pages/SongsPage";
import { Button } from "@/components/ui/button";
import { Empty, PageBoundary, PageHeader, useTitle } from "@/web/ui";
import { cn } from "@/lib/utils";
import { ConfirmProvider, useConfirm } from "@/lib/confirm";
import { ToastProvider } from "@/lib/toast";
import { roleAbilities, roleLabel, rolePermissions } from "@/core/roles";

const ORG_KEY = "church-slides.web.org";

function remembered(): string | null {
  try {
    return localStorage.getItem(ORG_KEY);
  } catch {
    return null;
  }
}

function remember(orgId: string | null): void {
  try {
    if (orgId) localStorage.setItem(ORG_KEY, orgId);
    else localStorage.removeItem(ORG_KEY);
  } catch {
    // Storage off: pick again next time.
  }
}

interface SignedIn {
  kind: "signed-in";
  session: WebSession;
  userId: string;
  email: string | null;
  memberships: Membership[];
  /** Organizations that added this person and are waiting for their yes. */
  invitations: Invitation[];
  org: Membership | null;
}

type State = { kind: "loading" } | { kind: "signing-out" } | { kind: "signed-out"; error?: string } | SignedIn;

const centred = "web-app flex min-h-dvh flex-col items-center justify-center gap-4 py-6 text-center [--web-pad-x:1.5rem]";

/** `persist` is for tests: the library kept in memory instead of IndexedDB. */
export function WebApp({ persist }: { persist?: (name: string) => Promise<Persist> } = {}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  const load = useCallback(async (session: WebSession) => {
    try {
      const { id, email, memberships, invitations } = await session.me();
      const pick = memberships.length === 1 ? memberships[0]! : (memberships.find((m) => m.orgId === remembered()) ?? null);
      // Old undo copies, and the oldest requests past 50 MB, go.
      void tidyAskThreads("web.").catch(() => undefined);
      setState({ kind: "signed-in", session, userId: id, email, memberships, invitations, org: pick });
    } catch (err) {
      setState({
        kind: "signed-out",
        error: err instanceof SignedOutError ? err.message : "Couldn't reach Church Slides. Check you're online, then reload.",
      });
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const fresh = await WebSession.finishSignIn();
        if (fresh) returnAfterSignIn();
        const session = fresh ?? WebSession.stored();
        if (session) await load(session);
        else setState({ kind: "signed-out" });
      } catch (err) {
        setState({ kind: "signed-out", error: err instanceof Error ? err.message : String(err) });
      }
    })();
  }, [load]);

  const signOut = useCallback(async (s: SignedIn) => {
    // Close the library first (unmounting it stops sync and lets go of the
    // database), so deleting it doesn't wait on this page.
    setState({ kind: "signing-out" });
    await s.session.signOut();
    remember(null);
    // Ask's conversations and notes stay: kept per person, so whoever signs
    // in next doesn't see them ("Delete all my data" removes them).
    await clearAllLibraries(s.memberships.map((m) => libraryDbName(s.session.server, m.orgId)));
    setState({ kind: "signed-out" });
  }, []);

  /** "Delete all my data": the account first, if asked (a refusal changes
   * nothing here), then everything this browser keeps, and signed out. */
  const deleteAll = useCallback(async (s: SignedIn, account: boolean) => {
    if (account) await s.session.api("DELETE", "/me", { confirm: "delete" });
    setState({ kind: "signing-out" });
    await s.session.signOut().catch(() => undefined);
    remember(null);
    await clearPageStorage(s.memberships.map((m) => libraryDbName(s.session.server, m.orgId)));
    setState({ kind: "signed-out" });
  }, []);

  // Pages name the tab while signed in; every other screen is just the app.
  useEffect(() => {
    if (state.kind !== "signed-in") document.title = "Church Slides";
  }, [state.kind]);

  if (state.kind === "loading") return <div className={`${centred} text-muted-foreground`}>Opening…</div>;
  if (state.kind === "signing-out") return <div className={`${centred} text-muted-foreground`}>Signing out…</div>;

  if (state.kind === "signed-out") {
    return (
      <div className={centred} data-testid="web-signed-out">
        <img src="/logo.svg" alt="" className="size-14" />
        <h1 className="text-2xl font-semibold tracking-tight">Church Slides</h1>
        <p className="w-full max-w-sm text-sm leading-relaxed text-muted-foreground">
          Plan services and keep your team&apos;s songs up to date from any device. They&apos;re ready on the slides computer on Sunday.
        </p>
        <Button className="h-11 px-4 min-w-40" onClick={() => void startWebSignIn()} data-testid="web-sign-in">
          Sign in
        </Button>
        <JoinWithInvite onJoin={(invite) => startWebSignIn(invite)} />
        {state.error && <p className="w-full max-w-sm text-sm text-red-600 dark:text-red-400">{state.error}</p>}
        <div className="flex items-center text-sm text-muted-foreground">
          <a href={SITE_URL} className="flex h-11 items-center px-3 hover:text-foreground">
            About Church Slides
          </a>
          <a href={helpUrl()} className="flex h-11 items-center px-3 hover:text-foreground">
            Help
          </a>
          <ThemeButton className="flex size-11 items-center justify-center hover:text-foreground" />
        </div>
      </div>
    );
  }

  const { org, memberships, email } = state;
  const invitations = state.invitations.length > 0 && (
    <Invitations
      invitations={state.invitations}
      onAnswer={async (i, join) => {
        const api = orgApi((method, path, body) => state.session.api(method, path, body));
        try {
          await (join ? api.acceptInvitation(i.id) : api.declineInvitation(i.id));
          if (join) remember(i.orgId);
        } catch (err) {
          throw err instanceof NotMemberError ? new Error("This invitation was withdrawn or has expired.") : err;
        } finally {
          await load(state.session);
        }
      }}
    />
  );
  const joinWithInvite = (
    <JoinWithInvite
      onJoin={async (invite) => {
        const api = orgApi((method, path, body) => state.session.api(method, path, body));
        try {
          const { membership } = await api.acceptInvite(invite);
          remember(membership.orgId);
        } catch (err) {
          throw err instanceof NotMemberError ? new Error("That invite doesn't work. Ask for a new one.") : err;
        }
        await load(state.session);
      }}
    />
  );
  if (!org) {
    return (
      <OrgPicker
        join={joinWithInvite}
        email={email}
        memberships={memberships}
        invitations={invitations}
        current={remembered()}
        onPick={(m) => {
          remember(m.orgId);
          setState({ ...state, org: m });
        }}
        onCheckAgain={() => void load(state.session)}
        onSignOut={() => void signOut(state)}
      />
    );
  }

  return (
    <OrgLibrary
      key={`${org.orgId}/${org.role}`}
      session={state.session}
      userId={state.userId}
      org={org}
      persist={persist}
      account={(waiting) => (
        <AccountPage
          email={email}
          userId={state.userId}
          api={state.session}
          org={org}
          memberships={memberships}
          invitations={invitations}
          join={joinWithInvite}
          waiting={waiting}
          onSwitch={() => setState({ ...state, org: null })}
          onLeft={() => void load(state.session)}
          onSignOut={() => void signOut(state)}
          onDeleteAll={(account) => deleteAll(state, account)}
        />
      )}
      onRemoved={() => void load(state.session)}
      onSignOut={() => void signOut(state)}
    />
  );
}

function OrgPicker({
  email,
  memberships,
  invitations,
  join,
  current,
  onPick,
  onCheckAgain,
  onSignOut,
}: {
  email: string | null;
  memberships: Membership[];
  invitations: ReactNode;
  /** "Join with an invite". */
  join: ReactNode;
  current: string | null;
  onPick: (m: Membership) => void;
  /** Read the memberships again (just accepted an invite). */
  onCheckAgain: () => void;
  onSignOut: () => void;
}) {
  const back = memberships.find((m) => m.orgId === current);
  return (
    <div className={centred} data-testid="web-choose-org">
      {invitations && <div className="w-full max-w-sm">{invitations}</div>}
      {memberships.length === 0 ? (
        <>
          <h1 className="text-xl font-semibold">You&apos;re not in an organization yet</h1>
          <p className="w-full max-w-sm text-sm leading-relaxed text-muted-foreground">
            Ask an owner or admin to add {email ?? "your email address"} to the team, then check again. Or create one in the Church
            Slides app under Settings → Account.
          </p>
          <Button className="h-11 px-4 min-w-40" onClick={onCheckAgain}>
            Check again
          </Button>
        </>
      ) : (
        <>
          <h1 className="text-xl font-semibold">Which organization?</h1>
          <div className="flex w-full max-w-sm flex-col gap-2">
            {memberships.map((m) => (
              <Button variant="outline" key={m.orgId} className="h-12 justify-between" onClick={() => onPick(m)} aria-current={m.orgId === current || undefined}>
                <span className="truncate">{m.orgName}</span>
                {m.orgId === current && <Check className="size-4 shrink-0 text-muted-foreground" aria-label="Current" />}
              </Button>
            ))}
            {back && (
              <button type="button" className="h-11 text-sm text-muted-foreground hover:text-foreground" onClick={() => onPick(back)}>
                Cancel
              </button>
            )}
          </div>
        </>
      )}
      {join}
      <button type="button" className="h-11 px-3 text-sm text-muted-foreground underline hover:text-foreground" onClick={onSignOut}>
        Sign out
      </button>
    </div>
  );
}

/** One organization's library, open and syncing. */
function OrgLibrary({
  session,
  userId,
  org,
  persist,
  account,
  onRemoved,
  onSignOut,
}: {
  session: WebSession;
  userId: string;
  org: Membership;
  persist?: (name: string) => Promise<Persist>;
  /** The Account page, told how many changes haven't gone up yet. */
  account: (waiting: number) => ReactNode;
  onRemoved: () => void;
  onSignOut: () => void;
}) {
  const [opened, setOpened] = useState<{ lib: WebLibrary; sync: LibrarySync } | null>(null);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const removed = useRef(onRemoved);
  removed.current = onRemoved;
  const { orgId, orgName } = org;

  useEffect(() => {
    let sync: LibrarySync | null = null;
    let store: RecordStore | null = null;
    let offStatus: (() => void) | null = null;
    let stopped = false;
    let toldRemoved = false;
    void (async () => {
      const name = libraryDbName(session.server, orgId);
      store = await RecordStore.open(await (persist ?? browserPersist)(name), userId);
      if (stopped) {
        store.close();
        return;
      }
      const api = <T,>(method: string, path: string, body?: unknown) =>
        session.api<T>(method, path, body).catch((err: unknown) => {
          // Once: the membership is read again, and this library closes.
          if (err instanceof NotMemberError && !toldRemoved) {
            toldRemoved = true;
            removed.current();
          }
          throw err;
        });
      sync = new LibrarySync(store, api, orgId, orgName, session.server);
      const lib = webLibrary(store, { changedHere: () => sync!.changedHere(), onChange: (l) => sync!.onChange(l) }, org.role);
      setStatus(sync.getStatus());
      offStatus = sync.onStatus(setStatus);
      sync.start();
      setOpened({ lib, sync });
    })();
    return () => {
      stopped = true;
      offStatus?.();
      sync?.stop();
      store?.close();
    };
  }, [session, userId, orgId, orgName, org.role, persist]);

  const route = useRoute();
  const perms = rolePermissions(org.role);
  // A service being presented: the band chart offers to follow it.
  const { live, practice } = useOrgLive(session, orgId, route.page === "song");
  const listenAddress = useCallback(() => practiceSocketUrl(session, orgId), [session, orgId]);
  // Ask: for anyone who plans services, when the organization's plan has it.
  // Signed out while open (from another device, or the sign-in ran out): Ask
  // goes from the screen until they sign in again.
  const signedOutHere = status?.state === "signed_out";
  const syncRef = useRef<LibrarySync | null>(null);
  syncRef.current = opened?.sync ?? null;
  const assistant = useMemo(
    () => (perms.editServices && !signedOutHere ? webAssistant(session, orgId, () => syncRef.current?.syncNow() ?? Promise.resolve()) : null),
    [perms.editServices, signedOutHere, session, orgId],
  );

  if (!opened || !status) return <div className={`${centred} text-muted-foreground`}>Opening {org.orgName}…</div>;
  if (!opened.lib.store.downloaded) {
    if (status.state === "loading") return <div className={`${centred} text-muted-foreground`}>Downloading {org.orgName}&apos;s library…</div>;
    const signedOut = status.state === "signed_out";
    return (
      <div className={centred}>
        <p className="w-full max-w-sm text-sm text-muted-foreground">
          {status.state === "offline"
            ? `You're offline. Connect once to download ${org.orgName}'s library.`
            : signedOut
              ? "You've been signed out. Reload to sign in again."
              : (status.message ?? `Couldn't download ${org.orgName}'s library.`)}
        </p>
        <Button variant="outline" className="h-11 px-4" onClick={() => (signedOut ? window.location.reload() : void opened.sync.syncNow())}>{signedOut ? "Reload" : "Try again"}</Button>
      </div>
    );
  }

  return (
    <LibraryProvider source={opened.lib}>
      <AssistantProvider
        backend={assistant}
        threadKey={askThreadKey(session.server, orgId, userId)}
        where={whereabouts(route)}
        onServiceGone={() => go({ page: "services" })}
        onOpenLink={(l) =>
          go(
            l.kind === "notes"
              ? { page: "account" }
              : l.kind === "service"
                ? { page: "service", id: l.id }
                : perms.editSongs
                  ? { page: "edit-song", id: l.id }
                  : { page: "song", id: l.id, key: null },
          )
        }
      >
      <div className="web-app min-h-dvh lg:flex">
        <ToastProvider>
          <ConfirmProvider>
            <TabBar route={route} orgName={org.orgName} />
            <div
              className={cn(
                "flex w-full flex-col pb-[calc(3.5rem+env(safe-area-inset-bottom))] lg:pb-0",
                // A service and the song editor are the desktop's screens: the
                // whole screen beside the tabs.
                fullScreen(route) ? "h-dvh lg:min-w-0 lg:flex-1" : "min-h-dvh max-w-3xl",
              )}
            >
              <SyncNotice status={status} onRetry={() => void opened.sync.syncNow()} />
              <main className={cn("flex-1", fullScreen(route) && "min-h-0")}>
                <PageBoundary resetKey={href(route)}>{page(route, { ...perms, owner: org.role === "owner" }, account(status.waiting), {
                  orgName: org.orgName,
                  bar: live ? <LiveNowBar /> : null,
                  listenAddress: practice ? listenAddress : undefined,
                  view: <LivePage session={session} orgId={orgId} orgName={orgName} onSignOut={onSignOut} />,
                })}</PageBoundary>
              </main>
            </div>
          </ConfirmProvider>
        </ToastProvider>
      </div>
      </AssistantProvider>
    </LibraryProvider>
  );
}

/** What "this service" and "this song" mean to Ask, from the address. */
function whereabouts(route: Route): Whereabouts {
  if (route.page === "service") return { serviceId: route.id };
  if (route.page === "song") return { songId: route.id, serviceId: route.from ?? undefined };
  if (route.page === "edit-song") return { songId: route.id ?? undefined, serviceId: route.from ?? undefined };
  return {};
}

/** The desktop's screens fill the window; the web's own pages are a column. */
function fullScreen(route: Route): boolean {
  return route.page === "service" || route.page === "edit-song" || route.page === "songs" || route.page === "song" || route.page === "live";
}

function page(
  route: Route,
  perms: { editSongs: boolean; editServices: boolean; owner: boolean },
  account: ReactNode,
  live: { orgName: string; bar: ReactNode; view: ReactNode; listenAddress?: () => Promise<string> },
): ReactNode {
  switch (route.page) {
    case "songs":
      return <SongsPage canAdd={perms.editSongs} owner={perms.owner} />;
    case "song":
      return (
        <SongPage
          // Another song on its own is a new page: Listen stops with the last.
          key={route.from ?? route.id}
          id={route.id}
          playKey={route.key}
          back={route.from ? href({ page: "service", id: route.from }) : href({ page: "songs" })}
          from={route.from ?? null}
          itemId={route.item ?? null}
          live={live.bar}
          listenAddress={live.listenAddress}
        />
      );
    case "edit-song":
      return perms.editSongs ? <SongEditorPage id={route.id} from={route.from ?? null} itemId={route.item ?? null} /> : <Empty>Your role can&apos;t edit songs.</Empty>;
    case "services":
      return (
        <>
          <PhoneBrand orgName={live.orgName} />
          <ServicesPage />
        </>
      );
    case "service":
      return <ServicePage id={route.id} created={!!route.created} />;
    case "account":
      return account;
    case "live":
      return live.view;
  }
}

/** Only when something's waiting or wrong: there's no Sync button. */
function SyncNotice({ status, onRetry }: { status: SyncStatus; onRetry: () => void }) {
  let text: string | null = null;
  if (status.state === "offline") {
    // The device can be online while the server isn't reachable: say which.
    const where = typeof navigator !== "undefined" && navigator.onLine === false ? "Offline." : "Can't reach Church Slides.";
    text =
      status.waiting > 0
        ? `${where} ${status.waiting} change${status.waiting === 1 ? "" : "s"} kept here, waiting to go up.`
        : `${where} Showing the library as it was.`;
  } else if (status.state === "signed_out") text = "You've been signed out. Reload to sign in again.";
  else if (status.state === "error" || status.message) text = status.message ?? "Couldn't sync.";
  if (!text) return null;
  return (
    <div className="flex items-center gap-3 border-b border-border bg-muted px-4 py-1.5 text-sm" role="status" data-testid="sync-notice">
      <span className="flex-1 py-1.5">{text}</span>
      {status.state !== "ok" && (
        <button
          type="button"
          className="-mr-2 h-11 shrink-0 px-2 underline"
          onClick={status.state === "signed_out" ? () => window.location.reload() : onRetry}
        >
          {status.state === "signed_out" ? "Reload" : "Try again"}
        </button>
      )}
    </div>
  );
}

/** Three tabs: along the bottom on a phone, down the side on a big screen. */
const SIDEBAR_EXTRA = "flex h-11 items-center gap-3 rounded-lg px-3 text-base text-muted-foreground hover:text-foreground";

/** Light or dark, shared with the website and the help (site/theme.js does it). */
function ThemeButton({ className, label = false }: { className?: string; label?: boolean }) {
  return (
    <button type="button" data-theme-toggle aria-label="Switch between light and dark" title="Light or dark" className={className}>
      <Sun className="hidden size-5 dark:block" aria-hidden />
      <Moon className="size-5 dark:hidden" aria-hidden />
      {label && (
        <>
          <span className="hidden dark:inline">Light mode</span>
          <span className="dark:hidden">Dark mode</span>
        </>
      )}
    </button>
  );
}

function Brand({ orgName, className }: { orgName: string; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <img src="/logo.svg" alt="" className="size-7" />
      <div className="min-w-0">
        <div className="text-lg font-semibold leading-tight tracking-tight">Church Slides</div>
        <div className="truncate text-xs text-muted-foreground">{orgName}</div>
      </div>
    </div>
  );
}

/** At the top of a phone's first page; a wide screen has it in the sidebar. */
function PhoneBrand({ orgName }: { orgName: string }) {
  return <Brand orgName={orgName} className="px-3 pb-1 pt-[calc(0.625rem+env(safe-area-inset-top))] sm:px-6 lg:hidden" />;
}

function TabBar({ route, orgName }: { route: Route; orgName: string }) {
  const inService = route.page === "service" || (route.page === "song" && !!route.from);
  const tabs = useMemo(
    () => [
      { to: href({ page: "services" }), label: "Services", icon: CalendarDays, on: route.page === "services" || inService },
      {
        to: href({ page: "songs" }),
        label: "Songs",
        icon: Music,
        on: !inService && (route.page === "songs" || route.page === "song" || route.page === "edit-song"),
      },
      { to: href({ page: "account" }), label: "Account", icon: UserRound, on: route.page === "account" },
    ],
    [route.page, inService],
  );
  const tab = (t: (typeof tabs)[number]) => (
    <a
      key={t.label}
      href={t.to}
      className={cn(
        "flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs",
        "lg:h-11 lg:flex-none lg:flex-row lg:justify-start lg:gap-3 lg:rounded-lg lg:px-3 lg:text-base",
        // Where you are is in bold; yellow is for what is picked on the page.
        t.on ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
      aria-current={t.on ? "page" : undefined}
    >
      <t.icon className="size-5" />
      {t.label}
    </a>
  );
  return (
    <nav
      className={cn(
        "fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background pb-[env(safe-area-inset-bottom)]",
        "lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-56 lg:shrink-0 lg:flex-col lg:border-t-0 lg:bg-card lg:pb-0",
      )}
      aria-label="Main"
    >
      <Brand orgName={orgName} className="hidden px-5 pb-4 pt-5 lg:flex" />
      <div className="mx-auto flex max-w-2xl lg:mx-0 lg:flex-col lg:gap-0.5 lg:px-3">
        {tabs.slice(0, 2).map(tab)}
        <AskButton
          className={cn(
            "flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs text-muted-foreground hover:text-foreground",
            "lg:h-11 lg:flex-none lg:flex-row lg:justify-start lg:gap-3 lg:rounded-lg lg:px-3 lg:text-base lg:[&_svg]:size-5",
          )}
        />
        {tabs.slice(2).map(tab)}
      </div>
      {/* On a phone these two are under Account. */}
      <div className="mt-auto hidden flex-col gap-0.5 px-3 pb-3 lg:flex">
        <a href={helpUrl()} className={SIDEBAR_EXTRA}>
          <CircleHelp className="size-5" />
          Help
        </a>
        <ThemeButton className={SIDEBAR_EXTRA} label />
      </div>
    </nav>
  );
}


function AccountPage({
  email,
  userId,
  api,
  org,
  memberships,
  invitations,
  join,
  waiting,
  onSwitch,
  onLeft,
  onSignOut,
  onDeleteAll,
}: {
  email: string | null;
  userId: string;
  /** The signed-in session, for the organization's team. */
  api: WebSession;
  org: Membership;
  memberships: Membership[];
  invitations: ReactNode;
  /** "Join with an invite". */
  join: ReactNode;
  /** Changes made here that haven't gone up: signing out would lose them. */
  waiting: number;
  onSwitch: () => void;
  /** Left this organization (from the team). */
  onLeft: () => void;
  onSignOut: () => void;
  /** "Delete all my data": throws with a message if the server refuses. */
  onDeleteAll: (account: boolean) => Promise<void>;
}) {
  const confirm = useConfirm();
  const [feedback, setFeedback] = useState(false);
  // The same team view and server calls as the slides computer's Settings → Account.
  const team = useMemo(() => orgApi((method, path, body) => api.api(method, path, body)), [api]);
  useTitle("Account");
  const signOut = async () => {
    if (waiting > 0) {
      const ok = await confirm({
        title: "Sign out anyway?",
        message: `${waiting === 1 ? "1 change" : `${waiting} changes`} made here ${waiting === 1 ? "hasn't" : "haven't"} reached Church Slides yet, and would be lost. Connect first to keep ${waiting === 1 ? "it" : "them"}.`,
        confirmLabel: "Sign out",
        variant: "destructive",
      });
      if (!ok) return;
    }
    onSignOut();
  };
  return (
    <>
      <PageHeader title="Account" />
      <div className="space-y-6 px-3 py-4 sm:px-6">
        {/* The wide sidebar has these two. */}
        <div className="flex gap-2 lg:hidden">
          <Button asChild variant="outline" className="h-11 flex-1 px-4">
            <a href={helpUrl()}>Help</a>
          </Button>
          <ThemeButton label className="flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-foreground/[0.07] px-4 text-sm font-medium hover:bg-foreground/[0.12]" />
        </div>
        <div>
          <div className="text-sm text-muted-foreground">Signed in as</div>
          <div className="font-medium">{email ?? "—"}</div>
        </div>
        {invitations}
        <div>
          <div className="text-sm text-muted-foreground">Organization</div>
          <div className="font-medium">
            {org.orgName} · {roleLabel(org.role)}
          </div>
          <div className="mt-1 text-sm text-muted-foreground">{roleAbilities(org.role)}</div>
          {memberships.length > 1 && (
            <Button variant="outline" className="h-11 px-4 mt-3" onClick={onSwitch}>
              Switch organization
            </Button>
          )}
          <div className="-ml-3 mt-1">{join}</div>
        </div>
        <AssistantMemories />
        <section aria-label="Team">
          <div className="mb-2 text-sm text-muted-foreground">Team</div>
          <OrganizationTeam api={team} membership={org} myUserId={userId} onLeft={onLeft} />
        </section>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Presenting a service is in the Church Slides app on the slides computer. Everything you change here shows up there.
        </p>
        <Button variant="outline" className="h-11 px-4 w-full" onClick={() => setFeedback(true)}>
          Send feedback
        </Button>
        <Button variant="outline" className="h-11 px-4 w-full" onClick={() => void signOut()} data-testid="web-sign-out">
          Sign out
        </Button>
        <ErrorReportsSetting />
        <DeleteAllData device="browser" signedIn onDelete={onDeleteAll} />
      </div>
      {feedback && (
        <FeedbackForm
          initialContact={email ?? ""}
          hasLog={false}
          onSend={sendWebFeedback}
          onEmail={(mailto) => window.location.assign(mailto)}
          onClose={() => setFeedback(false)}
        />
      )}
    </>
  );
}

/** Send error reports: on unless turned off, and only in the official web app. */
function ErrorReportsSetting() {
  const [on, setOn] = useState(webErrorReportsOn);
  if (!webErrorReportsAvailable()) return null;
  return (
    <label className="flex items-start gap-3 text-sm" data-testid="web-error-reports">
      <input
        type="checkbox"
        className="mt-0.5 size-5 shrink-0 accent-primary"
        checked={on}
        onChange={(e) => (setWebErrorReports(e.target.checked), setOn(e.target.checked))}
      />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">Send error reports</span>
        <span className="text-muted-foreground">
          When something breaks, tell us what failed, never what you typed or your songs.{" "}
          <a href={PRIVACY_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            Privacy
          </a>
        </span>
      </span>
    </label>
  );
}

/** Whose Ask thread: one per person per organization, in this browser.
 * With no user, the start every person's thread in the organization shares. */
function askThreadKey(server: string, orgId: string, userId: string): string {
  return `web.${new URL(server).host}.${orgId}.${userId}`;
}
