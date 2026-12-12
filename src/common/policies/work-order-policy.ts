import { UserRole } from '../enums/user-role.enum.js';
import { WorkOrderStatus } from '../enums/work-order-status.enum.js';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface.js';
import { buildingsManagedBy, isOrganisationWide } from './building-scope.js';

// Re-exported so the work order module has a single policy import.
export { isOrganisationWide };

/**
 * The work order fields resource-level authorization needs. The projection used
 * with these predicates must provide every field, so a missing one is a type
 * error rather than a silently allowed request.
 */
export interface WorkOrderAccessShape {
  id: string;
  buildingId: string;
  technicianId: string | null;
  status: WorkOrderStatus;
  maintenanceRequest: { createdById: string };
}

/** Statuses that still need attention, so a request counts as already worked. */
export const ACTIVE_WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = [
  WorkOrderStatus.PENDING,
  WorkOrderStatus.ASSIGNED,
  WorkOrderStatus.IN_PROGRESS,
  WorkOrderStatus.ON_HOLD,
  WorkOrderStatus.WAITING_FOR_REVIEW,
];

/** Statuses a work order never leaves. */
export const TERMINAL_WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = [
  WorkOrderStatus.COMPLETED,
  WorkOrderStatus.CANCELLED,
];

/**
 * The lifecycle. COMPLETED is only reachable through the complete endpoint
 * (it needs completion notes), and CANCELLED only through cancel (it needs a
 * reason), so both are absent from the assignable transitions below.
 */
const ALLOWED_TRANSITIONS: Record<WorkOrderStatus, readonly WorkOrderStatus[]> = {
  [WorkOrderStatus.PENDING]: [WorkOrderStatus.ASSIGNED, WorkOrderStatus.CANCELLED],
  // Accepting an assigned job moves it straight to work.
  [WorkOrderStatus.ASSIGNED]: [
    WorkOrderStatus.IN_PROGRESS,
    WorkOrderStatus.ON_HOLD,
    WorkOrderStatus.CANCELLED,
  ],
  // Work reaches the manager only through a completion submission, so
  // WAITING_FOR_REVIEW is set by the submission itself, never by a status patch.
  [WorkOrderStatus.IN_PROGRESS]: [
    WorkOrderStatus.WAITING_FOR_REVIEW,
    WorkOrderStatus.ON_HOLD,
    WorkOrderStatus.CANCELLED,
  ],
  // Resuming restores the status the job had before the hold.
  [WorkOrderStatus.ON_HOLD]: [
    WorkOrderStatus.ASSIGNED,
    WorkOrderStatus.IN_PROGRESS,
    WorkOrderStatus.WAITING_FOR_REVIEW,
    WorkOrderStatus.CANCELLED,
  ],
  // Approving completes the job; requesting improvements sends it back to work.
  [WorkOrderStatus.WAITING_FOR_REVIEW]: [
    WorkOrderStatus.COMPLETED,
    WorkOrderStatus.IN_PROGRESS,
    WorkOrderStatus.ON_HOLD,
    WorkOrderStatus.CANCELLED,
  ],
  [WorkOrderStatus.COMPLETED]: [],
  [WorkOrderStatus.CANCELLED]: [],
};

/** Roles that may create a work order from an approved request. */
const WORK_ORDER_AUTHORING_ROLES: readonly UserRole[] = [
  UserRole.ADMIN,
  UserRole.FACILITY_MANAGER,
];

export function canCreateWorkOrder(actor: AuthenticatedUser): boolean {
  return WORK_ORDER_AUTHORING_ROLES.includes(actor.role);
}

export function isWorkOrderTerminal(status: WorkOrderStatus): boolean {
  return TERMINAL_WORK_ORDER_STATUSES.includes(status);
}

/** True when the lifecycle allows moving from `from` to `to`. */
export function canTransitionWorkOrder(
  from: WorkOrderStatus,
  to: WorkOrderStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

/**
 * Overdue is derived from the deadline and the current status, never stored:
 * a work order is overdue when its deadline has passed and it is still active.
 */
export function isWorkOrderOverdue(
  workOrder: { deadline: Date | null; status: WorkOrderStatus },
  now: Date = new Date(),
): boolean {
  if (!workOrder.deadline) {
    return false;
  }

  if (isWorkOrderTerminal(workOrder.status)) {
    return false;
  }

  return workOrder.deadline.getTime() < now.getTime();
}

/**
 * Visibility. A technician sees only the jobs assigned to them — never another
 * technician's — and a requester sees the work done for a request they filed.
 */
export function canViewWorkOrder(
  actor: AuthenticatedUser,
  workOrder: WorkOrderAccessShape,
): boolean {
  if (isOrganisationWide(actor)) {
    return true;
  }

  switch (actor.role) {
    case UserRole.FACILITY_MANAGER:
      return buildingsManagedBy(actor).includes(workOrder.buildingId);
    case UserRole.TECHNICIAN:
      return workOrder.technicianId === actor.id;
    case UserRole.REQUESTER:
      return workOrder.maintenanceRequest.createdById === actor.id;
    default:
      return false;
  }
}

/** True when the actor may act on work inside `buildingId` at all. */
export function canWorkInBuilding(
  actor: AuthenticatedUser,
  buildingId: string,
): boolean {
  if (isOrganisationWide(actor)) {
    return true;
  }

  return (
    actor.role === UserRole.FACILITY_MANAGER &&
    buildingsManagedBy(actor).includes(buildingId)
  );
}

/** Creating, editing, assigning, reassigning and cancelling. */
export function canManageWorkOrder(
  actor: AuthenticatedUser,
  workOrder: WorkOrderAccessShape,
): boolean {
  return canWorkInBuilding(actor, workOrder.buildingId);
}

/** Accepting, starting, pausing and completing. */
export function canChangeWorkOrderStatus(
  actor: AuthenticatedUser,
  workOrder: WorkOrderAccessShape,
): boolean {
  if (isOrganisationWide(actor)) {
    return true;
  }

  switch (actor.role) {
    case UserRole.FACILITY_MANAGER:
      return buildingsManagedBy(actor).includes(workOrder.buildingId);
    case UserRole.TECHNICIAN:
      return workOrder.technicianId === actor.id;
    default:
      return false;
  }
}

/**
 * Evidence photos: the technician doing the job, the manager of its building,
 * and an administrator may attach them. A cancelled job is closed to new
 * evidence, but a completed one keeps accepting photos (proof of the finished
 * repair is often uploaded right after completing it).
 */
export function canUploadWorkOrderImages(
  actor: AuthenticatedUser,
  workOrder: WorkOrderAccessShape,
): boolean {
  if (workOrder.status === WorkOrderStatus.CANCELLED) {
    return false;
  }

  if (isOrganisationWide(actor)) {
    return true;
  }

  switch (actor.role) {
    case UserRole.FACILITY_MANAGER:
      return buildingsManagedBy(actor).includes(workOrder.buildingId);
    case UserRole.TECHNICIAN:
      return workOrder.technicianId === actor.id;
    default:
      return false;
  }
}

/** Viewing the technicians of a building and their workload. */
export function canViewTechnicianWorkload(actor: AuthenticatedUser): boolean {
  return isOrganisationWide(actor) || actor.role === UserRole.FACILITY_MANAGER;
}
