import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import {
  buildingsManagedBy,
  isOrganisationWide,
} from '../common/policies/building-scope.js';

/**
 * The audit rows a caller may read.
 *
 * ADMIN reads the whole platform: in this application an
 * administrator creates buildings and assigns their managers, so there is no
 * smaller set of buildings that is "theirs" (the same rule the analytics module
 * documents). A FACILITY_MANAGER reads the rows of the buildings they run, and
 * nothing else — an event with no building, or one from another building, is
 * invisible. Technicians and requesters have no audit access at all.
 */
export interface ActivityLogScope {
  /** True for organisation-wide roles. */
  all: boolean;
  /** The buildings a facility manager may read; empty when they run none. */
  buildingIds: string[];
  /** When set, the caller may only read rows they performed themselves. */
  actorId?: string;
}

export function resolveActivityLogScope(actor: AuthenticatedUser): ActivityLogScope {
  if (isOrganisationWide(actor)) {
    return { all: true, buildingIds: [] };
  }

  if (actor.role === UserRole.FACILITY_MANAGER) {
    return { all: false, buildingIds: buildingsManagedBy(actor) };
  }

  if (actor.role === UserRole.TECHNICIAN || actor.role === UserRole.REQUESTER) {
    return { all: false, buildingIds: [], actorId: actor.id };
  }

  throw new ForbiddenException(
    'You do not have permission to view activity logs',
  );
}

/** Pushed into every query; an empty scope can never match a row. */
export function activityLogScopeWhere(
  scope: ActivityLogScope,
): Prisma.ActivityLogWhereInput {
  if (scope.all) {
    return {};
  }

  if (scope.actorId) {
    return { actorId: scope.actorId };
  }

  return { buildingId: { in: scope.buildingIds } };
}

export function canReadBuilding(
  scope: ActivityLogScope,
  buildingId: string,
): boolean {
  return scope.all || scope.buildingIds.includes(buildingId);
}

export function assertCanReadBuilding(
  scope: ActivityLogScope,
  buildingId: string,
): void {
  if (!canReadBuilding(scope, buildingId)) {
    throw new ForbiddenException(
      'You are not allowed to view the activity of this building',
    );
  }
}

export function assertActivityLogVisible(
  scope: ActivityLogScope,
  row: { buildingId: string | null },
): void {
  if (scope.all) {
    return;
  }

  if (!row.buildingId || !scope.buildingIds.includes(row.buildingId)) {
    throw new ForbiddenException(
      'You are not allowed to view this activity log',
    );
  }
}
