/**
 * An organization on the Church Slides server: its team, invites and band
 * links. The same calls from every client; each gives the way it reaches
 * the server (the desktop through its Rust side, which holds the sign-in;
 * the web app through its browser session).
 */

import type { Role } from "@/core/roles";

/** Call `{server}/v1{path}` as the signed-in person. */
export type ApiCall = <T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown) => Promise<T>;

export interface Member {
  userId: string;
  displayName: string | null;
  /** Shown to owners and admins, and to each person for themselves. */
  email?: string;
  role: Role;
  joinedAt: number;
}

/** Someone added by email who hasn't signed in with that address yet. */
export interface PendingMember {
  id: string;
  email: string;
  role: Role;
  createdAt: number;
  expiresAt: number;
}

/** An organization that added me by email, waiting for my yes (I'm already in
 * another one). */
export interface Invitation {
  id: string;
  orgId: string;
  orgName: string;
  role: Role;
}

export interface BandLink {
  device: { id: string; name: string; canLead: boolean };
  /** Open on a phone or tablet; shown once. */
  url: string;
}

/** Whether an organization's service is live: the slides computer is in its room. */
export interface LiveStatus {
  hostConnected: boolean;
  devices: number;
  /** A member's practice can be followed (Listen). Absent: an older server. */
  practice?: boolean;
}

export type OrgApi = ReturnType<typeof orgApi>;

export function orgApi(api: ApiCall) {
  const org = (orgId: string) => `/orgs/${encodeURIComponent(orgId)}`;
  return {
    createOrganization: (name: string) =>
      api<{ org: { id: string; name: string } }>("POST", "/orgs", {
        name,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    listMembers: (orgId: string) => api<{ members: Member[] }>("GET", `${org(orgId)}/members`),
    setMemberRole: (orgId: string, userId: string, role: Role) =>
      api<null>("PATCH", `${org(orgId)}/members/${encodeURIComponent(userId)}`, { role }),
    /** Remove someone, or leave (your own user id). */
    removeMember: (orgId: string, userId: string) => api<null>("DELETE", `${org(orgId)}/members/${encodeURIComponent(userId)}`),
    /** Added by email and not signed in yet (owners and admins). */
    listPendingMembers: (orgId: string) => api<{ pending: PendingMember[] }>("GET", `${org(orgId)}/pending-members`),
    /** Whoever signs in with this address joins with `role`. */
    addPendingMember: (orgId: string, email: string, role: Role) =>
      api<{ pending: PendingMember }>("POST", `${org(orgId)}/pending-members`, { email: email.trim(), role }),
    removePendingMember: (orgId: string, id: string) =>
      api<null>("DELETE", `${org(orgId)}/pending-members/${encodeURIComponent(id)}`),
    /** A link anyone can use to join with `role`, for 14 days. */
    createInvite: (orgId: string, role: Role) => api<{ url: string }>("POST", `${org(orgId)}/invites`, { role }),
    acceptInvite: (invite: string) =>
      api<{ membership: { orgId: string; orgName: string; role: Role }; joined: boolean }>("POST", "/invites/accept", { invite: invite.trim() }),
    /** Join an organization that added me by email, or say no to it. */
    acceptInvitation: (id: string) => api<unknown>("POST", `/me/invitations/${encodeURIComponent(id)}/accept`),
    declineInvitation: (id: string) => api<unknown>("DELETE", `/me/invitations/${encodeURIComponent(id)}`),
    /** A one-use address for this computer to connect to the live room as the operator. */
    createLiveTicket: (orgId: string) => api<{ url: string }>("POST", `${org(orgId)}/live/ticket`),
    /** Whether the organization's service is live now. */
    liveStatus: (orgId: string) => api<LiveStatus>("GET", `${org(orgId)}/live`),
    /** A one-use address for a member's socket to the live room. */
    memberLiveTicket: (orgId: string) => api<{ url: string }>("POST", `${org(orgId)}/live/member-ticket`),
    /** A one-use address for a member's practice to be followed. */
    practiceTicket: (orgId: string) => api<{ url: string }>("POST", `${org(orgId)}/practice/ticket`),
    /** A link for a band device (or, with `canLead`, the worship leader's). */
    createBandLink: (orgId: string, name: string, canLead: boolean) =>
      api<BandLink>("POST", `${org(orgId)}/band-devices`, { name, canLead }),
  };
}
