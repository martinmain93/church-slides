/**
 * Signing in to a Church Slides server (optional; docs/server-protocol/).
 * The Rust side does the OAuth flow, keeps the refresh token in the system
 * keychain, and talks to the server; this is the interface's view of it.
 */
import { canRunLive } from "@/core/roles";
import { orgApi, type OrgApi } from "@/lib/account/orgApi";
import { invoke } from "@/lib/invoke";

export interface Membership {
  orgId: string;
  orgName: string;
  role: "owner" | "admin" | "set_leader" | "operator" | "member" | string;
}

export interface AccountStatus {
  signedIn: boolean;
  userId: string | null;
  email: string | null;
  displayName: string | null;
  memberships: Membership[];
  server: string;
  serverIsDefault: boolean;
}

/** What's known locally, instantly. */
export const accountStatus = () => invoke<AccountStatus>("account_status");
/** Ask the server; offline, returns what's known. */
/** Who's signed in on this computer, without the Keychain check (never waits on a prompt). */
export const signedInUserId = () => invoke<string | null>("account_user_id");
export const refreshAccount = () => invoke<AccountStatus>("account_refresh");
/** Opens the system browser and waits (up to 5 minutes) for the reply. With
 * an invite link, a new person needs no pilot passcode and joins that
 * organization as they sign in. */
export const signIn = (invite?: string) =>
  invoke<AccountStatus>("account_sign_in", { invite: invite ?? null }).then((s) => {
    // Ask's conversation is per person: pick up whose it is now.
    window.dispatchEvent(new Event("focus"));
    return s;
  });
// Ask's conversations and notes stay: they're kept per person, so whoever
// signs in next doesn't see them ("Delete all my data" removes them).
export const signOut = () => invoke<AccountStatus>("account_sign_out");
export const signOutEverywhere = () => invoke<AccountStatus>("account_sign_out_everywhere");

export { roleLabel } from "@/core/roles";

// --- Organizations (signed in): the calls every client makes ---------------------


/** The organization calls, through this computer's sign-in (held in Rust). */
export const desktopOrgApi: OrgApi = orgApi((method, path, body) =>
  invoke("account_api", { method, path, body: body ?? null }),
);
export const {
  createOrganization,
  listMembers,
  setMemberRole,
  removeMember,
  createInvite,
  acceptInvite,
  createLiveTicket,
  createBandLink,
} = desktopOrgApi;

// --- The live set -------------------------------------------------------------------

/**
 * Which organization this computer's services go to: the one whose library
 * is open (`openLibraryId`), so a service goes live where its songs are.
 * With this computer's own library open, the first organization whose role
 * runs the live set. Null when signed out or in none that can.
 */
export function liveOrganization(status: AccountStatus | null, openLibraryId?: string | null): Membership | null {
  if (!status?.signedIn) return null;
  const eligible = status.memberships.filter((m) => canRunLive(m.role));
  const open = status.memberships.find((m) => m.orgId === openLibraryId);
  if (open) return canRunLive(open.role) ? open : null;
  return eligible[0] ?? null;
}

