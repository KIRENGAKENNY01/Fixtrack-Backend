import { MaintenanceStatus } from '../enums/maintenance-status.enum.js';
import { UserRole } from '../enums/user-role.enum.js';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface.js';
import { buildingsManagedBy, isOrganisationWide } from './building-scope.js';

// Kept exported for the existing callers; the predicate is shared with the
// work order policy, so both modules scope roles the same way.
export { isOrganisationWide };

/**
 * The request fields resource-level authorization needs. Projections used with
 * these predicates must provide all four, so a missing field is a type error
 * rather than a silently allowed request.
 */
export interface RequestAccessShape {
  createdById: string;
  buildingId: string;
  assignedTechnicianId: string | null;
  status: MaintenanceStatus;
}

/**
 * Roles that may submit a maintenance request: the occupant who reported the
 * problem, or the facility manager filing it on the building's behalf.
 * Administrators run buildings and staff accounts; they do not report repairs.
 */
const REQUESTER_ROLES: readonly UserRole[] = [
  UserRole.FACILITY_MANAGER,
  UserRole.REQUESTER,
];

/** Statuses a request may move to. CLOSED is terminal. */
const ALLOWED_TRANSITIONS: Record<MaintenanceStatus, readonly MaintenanceStatus[]> = {
  [MaintenanceStatus.OPEN]: [
    MaintenanceStatus.IN_PROGRESS,
    MaintenanceStatus.ON_HOLD,
    MaintenanceStatus.CLOSED,
  ],
  [MaintenanceStatus.IN_PROGRESS]: [
    MaintenanceStatus.ON_HOLD,
    MaintenanceStatus.RESOLVED,
    MaintenanceStatus.CLOSED,
  ],
  [MaintenanceStatus.ON_HOLD]: [
    MaintenanceStatus.IN_PROGRESS,
    MaintenanceStatus.CLOSED,
  ],
  [MaintenanceStatus.RESOLVED]: [
    MaintenanceStatus.CLOSED,
    MaintenanceStatus.IN_PROGRESS,
  ],
  [MaintenanceStatus.CLOSED]: [],
};

/** The building an actor is scoped to; null for organisation-wide roles. */
export function actorBuildingId(actor: AuthenticatedUser): string | null {
  return actor.buildingId ?? null;
}

export function canCreateMaintenanceRequest(actor: AuthenticatedUser): boolean {
  return REQUESTER_ROLES.includes(actor.role);
}

/** True when the actor may act inside `buildingId` at all. */
export function canAccessBuilding(
  actor: AuthenticatedUser,
  buildingId: string,
): boolean {
  if (isOrganisationWide(actor)) {
    return true;
  }

  if (actor.role === UserRole.FACILITY_MANAGER) {
    return buildingsManagedBy(actor).includes(buildingId);
  }

  return actorBuildingId(actor) === buildingId;
}

export function canViewMaintenanceRequest(
  actor: AuthenticatedUser,
  request: RequestAccessShape,
): boolean {
  if (isOrganisationWide(actor)) {
    return true;
  }

  // Everyone may see what they reported.
  if (request.createdById === actor.id) {
    return true;
  }

  switch (actor.role) {
    case UserRole.FACILITY_MANAGER:
      return buildingsManagedBy(actor).includes(request.buildingId);
    case UserRole.TECHNICIAN:
      // A technician sees the work assigned to them, not the whole building.
      return request.assignedTechnicianId === actor.id;
    default:
      return false;
  }
}

/**
 * Detail edits (title, description, category, priority). Status and assignment
 * are deliberately not part of this decision — they have their own rules.
 */
export function canUpdateMaintenanceRequestDetails(
  actor: AuthenticatedUser,
  request: RequestAccessShape,
): boolean {
  if (isOrganisationWide(actor)) {
    return true;
  }

  switch (actor.role) {
    case UserRole.FACILITY_MANAGER:
      // A closed request is history: only an administrator may still edit it.
      return (
        buildingsManagedBy(actor).includes(request.buildingId) &&
        request.status !== MaintenanceStatus.CLOSED
      );
    case UserRole.REQUESTER:
      // A requester may correct their report while nobody has picked it up;
      // once work started, changing the problem description is no longer
      // theirs to do.
      return (
        request.createdById === actor.id &&
        request.status === MaintenanceStatus.OPEN
      );
    default:
      return false;
  }
}

/**
 * Replying on the thread. Everyone who can already read the request takes part
 * in the conversation (requester, the building's manager, the assigned
 * technician, administrators); a closed request is history and is not reopened
 * by a message.
 */
export function canCommentOnMaintenanceRequest(
  actor: AuthenticatedUser,
  request: RequestAccessShape,
): boolean {
  return (
    request.status !== MaintenanceStatus.CLOSED &&
    canViewMaintenanceRequest(actor, request)
  );
}

/** Attaching evidence is allowed to whoever may already read the request. */
export function canUploadMaintenanceImages(
  actor: AuthenticatedUser,
  request: RequestAccessShape,
): boolean {
  return (
    request.status !== MaintenanceStatus.CLOSED &&
    canViewMaintenanceRequest(actor, request)
  );
}

export function canChangeMaintenanceStatus(
  actor: AuthenticatedUser,
  request: RequestAccessShape,
): boolean {
  if (isOrganisationWide(actor)) {
    return true;
  }

  switch (actor.role) {
    case UserRole.FACILITY_MANAGER:
      return buildingsManagedBy(actor).includes(request.buildingId);
    case UserRole.TECHNICIAN:
      return request.assignedTechnicianId === actor.id;
    default:
      return false;
  }
}

export function canAssignTechnician(
  actor: AuthenticatedUser,
  request: RequestAccessShape,
): boolean {
  if (isOrganisationWide(actor)) {
    return true;
  }

  return (
    actor.role === UserRole.FACILITY_MANAGER &&
    buildingsManagedBy(actor).includes(request.buildingId)
  );
}

export function canTransitionMaintenanceStatus(
  from: MaintenanceStatus,
  to: MaintenanceStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}
