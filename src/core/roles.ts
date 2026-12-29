/**
 * What each role in an organization is called and may do, the same on
 * every client (docs/server-protocol, "Sync": who may change what).
 */

export type Role = "owner" | "admin" | "set_leader" | "operator" | "member";

/** Roles an invite or a role change can give; ownership only moves by transfer. */
export const ASSIGNABLE_ROLES: Role[] = ["member", "operator", "set_leader", "admin"];

/** A role's name as people see it. */
const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  set_leader: "Worship leader",
  operator: "Operator",
  member: "Member",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

/** What someone may change in a library. */
export interface Permissions {
  editSongs: boolean;
  editServices: boolean;
}

/** Everything: this computer's own library, or an owner. */
export const ALL_PERMISSIONS: Permissions = { editSongs: true, editServices: true };

/** What a role may change in the library. */
export function rolePermissions(role: string): Permissions {
  const editSongs = role === "owner" || role === "admin" || role === "operator";
  return { editSongs, editServices: editSongs || role === "set_leader" };
}

/** What a role may do, said in one line. */
export function roleAbilities(role: string): string {
  const { editSongs, editServices } = rolePermissions(role);
  return editSongs ? "You can edit songs and services." : editServices ? "You can plan services. Songs are read-only." : "You can see songs and services.";
}

/** What a role is for, in one line, when giving it to someone. */
export function roleHint(role: string): string {
  switch (role) {
    case "admin":
      return "Everything an operator does, and manages the team.";
    case "operator":
      return "Runs services, and edits songs and services. Right for the slides computer.";
    case "set_leader":
      return "Plans services and leads the band. Can't edit songs.";
    default:
      return "Sees services and songs to practise. Can't change them.";
  }
}

export const canManageTeam = (role: string) => role === "owner" || role === "admin";

/** Roles that run the live set (publish a service to the organization's room). */
export const canRunLive = (role: string) => role === "owner" || role === "admin" || role === "operator";

/** Roles that make band links. */
export const canManageBandLinks = canRunLive;
