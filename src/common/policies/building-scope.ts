import { UserRole } from '../enums/user-role.enum.js';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface.js';

/** Roles whose scope is the whole organisation, not a single building. */
export const ORGANISATION_WIDE_ROLES: readonly UserRole[] = [
  UserRole.ADMIN,
];

export function isOrganisationWide(actor: AuthenticatedUser): boolean {
  return ORGANISATION_WIDE_ROLES.includes(actor.role);
}

/**
 * The buildings an actor may administer.
 *
 * A facility manager's scope comes from Building.managerId, which JwtStrategy
 * reads on every request, so an administrator reassigning a building takes
 * effect immediately. `buildingId` stays as a fallback for callers that only
 * know the account's home building.
 */
export function buildingsManagedBy(actor: AuthenticatedUser): string[] {
  if (actor.role === UserRole.ADMIN) {
    return [];
  }

  if (actor.role === UserRole.FACILITY_MANAGER) {
    if (actor.managedBuildingIds?.length) {
      return [...actor.managedBuildingIds];
    }

    return actor.buildingId ? [actor.buildingId] : [];
  }

  return actor.buildingId ? [actor.buildingId] : [];
}
