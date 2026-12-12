import type { UserRole } from '../enums/user-role.enum.js';

/** The authenticated principal attached to every request by JwtStrategy. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  /**
   * The building the account is scoped to: a requester's or technician's home
   * building, or a facility manager's default managed building. Null for
   * organisation-wide roles.
   */
  buildingId?: string | null;
  /**
   * Every building a FACILITY_MANAGER runs, read from Building.managerId on
   * each request. Empty for other roles; policies fall back to buildingId when
   * a caller does not supply it.
   */
  managedBuildingIds?: string[];
}

/** Claims carried by the short-lived access token. */
export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
}
