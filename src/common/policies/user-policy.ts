import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface.js';
import { UserRole } from '../enums/user-role.enum.js';
import { buildingsManagedBy } from './building-scope.js';

interface TargetUser {
  id: string;
  role: UserRole;
  /** The account's building; a facility manager is limited to their own. */
  buildingId?: string | null;
}

/**
 * A facility manager may only reach accounts of a building they run. An
 * account with no building yet is reachable, because placing a new technician
 * or requester into one is exactly what the manager is there to do.
 */
function managerReaches(actor: AuthenticatedUser, target: TargetUser): boolean {
  return (
    target.buildingId == null ||
    buildingsManagedBy(actor).includes(target.buildingId)
  );
}

const OPERATIONAL_ROLES: readonly UserRole[] = [UserRole.TECHNICIAN, UserRole.REQUESTER];

/** Roles an ADMIN may hand out: operational roles plus facility managers. */
const ADMIN_ASSIGNABLE_ROLES: readonly UserRole[] = [
  UserRole.FACILITY_MANAGER,
  ...OPERATIONAL_ROLES,
];

/**
 * Single place where FixTrack's user-administration rules live. The services
 * call these predicates; no controller or client payload decides access.
 */
export function canAssignRole(actor: AuthenticatedUser, role: UserRole): boolean {
  switch (actor.role) {
    case UserRole.ADMIN:
      // includes() checks whether the requested role exists inside the array.
      return ADMIN_ASSIGNABLE_ROLES.includes(role);
    case UserRole.FACILITY_MANAGER:
      return OPERATIONAL_ROLES.includes(role);
    default:
      return false;
  }
}

/**
 * Building membership is assigned administratively: administrators may place an
 * account in any building, a facility manager only in a building they run.
 * Requesters and technicians never assign membership, including their own.
 */
export function canAssignBuilding(
  actor: AuthenticatedUser,
  buildingId: string | null,
): boolean {
  if (actor.role === UserRole.ADMIN) {
    return true;
  }

  return (
    actor.role === UserRole.FACILITY_MANAGER &&
    buildingId !== null &&
    buildingsManagedBy(actor).includes(buildingId)
  );
}

export function canViewUser(actor: AuthenticatedUser, target: TargetUser): boolean {
  // every authenticated user can view their own account.
  if (actor.id === target.id) {
    return true;
  }

  // A facility manager can view technicians and requesters, but not administrators.
  switch (actor.role) {
    case UserRole.ADMIN:
      return true;
    case UserRole.FACILITY_MANAGER:
      return OPERATIONAL_ROLES.includes(target.role) && managerReaches(actor, target);
    default:
      return false;
  }
}

/** Administrative actions on another account (status, deletion, role change). */
export function canManageUser(actor: AuthenticatedUser, target: TargetUser): boolean {
  if (actor.id === target.id) {
    return false;
  }

  switch (actor.role) {
    case UserRole.ADMIN:
      return true;
    case UserRole.FACILITY_MANAGER:
      return OPERATIONAL_ROLES.includes(target.role) && managerReaches(actor, target);
    default:
      return false;
  }
}

/**
 * Roles an actor may list. `undefined` means every role; an empty list means
 * the actor has no user-directory access at all.
 */

// This function determines which categories of users someone is allowed to see in the user directory.
export function visibleRolesFor(actor: AuthenticatedUser): UserRole[] | undefined {
  switch (actor.role) {
    case UserRole.ADMIN:
      return undefined;
    case UserRole.FACILITY_MANAGER:
      return [...OPERATIONAL_ROLES];
    default:
      return [];
  }
}
