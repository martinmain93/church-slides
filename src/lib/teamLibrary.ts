/**
 * Showing an organization's library after signing in, joining or creating
 * one. Settings asks; `TeamLibraryOpener` in the app shell does it, since a
 * sign-in can finish (in the browser) after Settings closed, or mid-service,
 * when libraries can't switch.
 */

import { accountStatus, answerInvitation } from "@/lib/account";
import type { Invitation } from "@/lib/account/orgApi";
import { listLibraries, openLibrary } from "@/lib/tauri";

export interface TeamOrg {
  orgId: string;
  orgName: string;
}

/** Organizations whose library this computer could show now: one opens, more
 * are asked about. An empty list calls off a request still waiting. */
export const SHOW_TEAM_LIBRARY = "church-slides:show-team-library";

export function showTeamLibrary(orgs: TeamOrg[]): void {
  window.dispatchEvent(new CustomEvent<TeamOrg[]>(SHOW_TEAM_LIBRARY, { detail: orgs }));
}

/** After a sign-in: any of the person's organizations will do, so one that's
 * already open stays open. */
export async function showTeamLibraryAfterSignIn(orgs: TeamOrg[]): Promise<void> {
  const open = (await listLibraries().catch(() => [])).find((l) => l.open);
  if (orgs.length > 0 && !orgs.some((o) => o.orgId === open?.id)) showTeamLibrary(orgs);
}

/** Answer an invitation; once joined, show that organization's library. */
export async function answerAndShow(invitation: Invitation, join: boolean): Promise<void> {
  await answerInvitation(invitation, join);
  if (join) showTeamLibrary([invitation]);
}

/** Go back to this computer's own library: its person is no longer in `left`. */
export const SHOW_OWN_LIBRARY = "church-slides:show-own-library";
export function showOwnLibrary(left: TeamOrg): void {
  window.dispatchEvent(new CustomEvent<TeamOrg>(SHOW_OWN_LIBRARY, { detail: left }));
}

/** After saying no to opening another library: if the one that's open is an
 * organization's this person isn't in (someone else signed in here before),
 * the computer goes back to its own. */
export async function leaveOthersLibrary(): Promise<void> {
  const [now, all] = await Promise.all([accountStatus(), listLibraries()]);
  const open = all.find((l) => l.open && l.kind === "organization");
  if (now.signedIn && open && !now.memberships.some((m) => m.orgId === open.id)) showOwnLibrary({ orgId: open.id, orgName: open.name });
}

/** Open an organization's library; what to tell the person. */
export async function openTeamLibrary(org: TeamOrg): Promise<string> {
  await openLibrary(org.orgId);
  // Listed only while it has songs of its own.
  const own = (await listLibraries().catch(() => [])).some((l) => l.kind === "computer");
  return `Now showing ${org.orgName}'s library.${own ? " This computer's own songs are still here: switch at the top left." : ""}`;
}

/** The one-time offer: this computer's library becomes the organization's. */
export const moveOffer = (orgName: string) => ({
  title: `Use this computer's library for ${orgName}?`,
  message: `Its songs, charts, services, history and look move into ${orgName}, so everyone on the team gets them. This computer's own library starts empty (a backup is kept). This can only be done while ${orgName} has no songs.`,
  confirmLabel: "Move the library",
});

export const movedMessage = (orgName: string) => `This computer's songs are now ${orgName}'s. They're going up now.`;
