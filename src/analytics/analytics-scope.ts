import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import {
  buildingsManagedBy,
  isOrganisationWide,
} from '../common/policies/building-scope.js';
import { inList, type SqlConditions, type SqlParams } from './sql.util.js';

export const ANALYTICS_AUDIENCES = [
  'ORGANISATION',
  'MANAGED_BUILDINGS',
  'OWN_WORK_ORDERS',
  'OWN_REQUESTS',
] as const;

export type AnalyticsAudience = (typeof ANALYTICS_AUDIENCES)[number];

/**
 * What a caller is allowed to aggregate over. The filters are pushed into
 * every query, so no endpoint has to remember to apply the role rules and no
 * response can widen the caller's view.
 */
export interface AnalyticsScope {
  audience: AnalyticsAudience;
  /**
   * The buildings the caller may read. `null` means the whole organisation;
   * an empty array means the caller manages no building and must see nothing.
   */
  buildingIds: string[] | null;
  /** Set for a technician: their own jobs, and nothing else. */
  technicianId: string | null;
  /** Set for a requester: their own reports, and nothing else. */
  requesterId: string | null;
  canSeeRequests: boolean;
  canSeeWorkOrders: boolean;
  canSeeTechnicians: boolean;
  canSeeBuildings: boolean;
}

/**
 * Scope by role.
 *
 * ADMIN is organisation-wide, matching the rest of the API: administrators
 * create buildings and assign managers, so there is no smaller set of
 * buildings that is "theirs". A FACILITY_MANAGER's buildings come from
 * Building.managerId, read into the token on every request, so reassigning a
 * building takes effect immediately.
 */
export function resolveAnalyticsScope(actor: AuthenticatedUser): AnalyticsScope {
  if (isOrganisationWide(actor)) {
    return {
      audience: 'ORGANISATION',
      buildingIds: null,
      technicianId: null,
      requesterId: null,
      canSeeRequests: true,
      canSeeWorkOrders: true,
      canSeeTechnicians: true,
      canSeeBuildings: true,
    };
  }

  switch (actor.role) {
    case UserRole.FACILITY_MANAGER: {
      return {
        audience: 'MANAGED_BUILDINGS',
        buildingIds: buildingsManagedBy(actor),
        technicianId: null,
        requesterId: null,
        canSeeRequests: true,
        canSeeWorkOrders: true,
        canSeeTechnicians: true,
        canSeeBuildings: true,
      };
    }
    case UserRole.TECHNICIAN:
      // Personal work order performance only: no request or building reports.
      return {
        audience: 'OWN_WORK_ORDERS',
        buildingIds: null,
        technicianId: actor.id,
        requesterId: null,
        canSeeRequests: false,
        canSeeWorkOrders: true,
        canSeeTechnicians: true,
        canSeeBuildings: false,
      };
    case UserRole.REQUESTER:
      // Personal maintenance request statistics only.
      return {
        audience: 'OWN_REQUESTS',
        buildingIds: null,
        technicianId: null,
        requesterId: actor.id,
        canSeeRequests: true,
        canSeeWorkOrders: false,
        canSeeTechnicians: false,
        canSeeBuildings: false,
      };
    default:
      throw new ForbiddenException('Your role has no analytics scope');
  }
}

export function requestScopeWhere(
  scope: AnalyticsScope,
): Prisma.MaintenanceRequestWhereInput {
  if (scope.audience === 'OWN_REQUESTS') {
    return { createdById: scope.requesterId ?? '' };
  }

  return scope.buildingIds ? { buildingId: { in: scope.buildingIds } } : {};
}

export function workOrderScopeWhere(
  scope: AnalyticsScope,
): Prisma.WorkOrderWhereInput {
  if (scope.audience === 'OWN_WORK_ORDERS') {
    return { technicianId: scope.technicianId ?? '' };
  }

  return scope.buildingIds ? { buildingId: { in: scope.buildingIds } } : {};
}

export function applyRequestScopeSql(
  conditions: SqlConditions,
  params: SqlParams,
  scope: AnalyticsScope,
): void {
  if (scope.requesterId) {
    conditions.add(`r."createdById" = ${params.bind(scope.requesterId)}`);
  }

  if (scope.buildingIds) {
    conditions.add(inList('r."buildingId"', scope.buildingIds, params));
  }
}

export function applyWorkOrderScopeSql(
  conditions: SqlConditions,
  params: SqlParams,
  scope: AnalyticsScope,
): void {
  if (scope.technicianId) {
    conditions.add(`wo."technicianId" = ${params.bind(scope.technicianId)}`);
  }

  if (scope.buildingIds) {
    conditions.add(inList('wo."buildingId"', scope.buildingIds, params));
  }
}
