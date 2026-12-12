import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import {
  applyWorkOrderScopeSql,
  requestScopeWhere,
  resolveAnalyticsScope,
  workOrderScopeWhere,
} from './analytics-scope.js';
import { SqlConditions, SqlParams } from './sql.util.js';

const BUILDING_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BUILDING_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function actor(overrides: Partial<AuthenticatedUser> = {}): AuthenticatedUser {
  return {
    id: USER_ID,
    email: 'user@fixtrack.test',
    firstName: 'Test',
    lastName: 'User',
    role: UserRole.REQUESTER,
    ...overrides,
  };
}

describe('analytics scope', () => {
  it('gives organisation-wide roles every building', () => {
    for (const role of [UserRole.ADMIN]) {
      const scope = resolveAnalyticsScope(actor({ role }));

      expect(scope.audience).toBe('ORGANISATION');
      expect(scope.buildingIds).toBeNull();
      expect(scope.canSeeRequests).toBe(true);
      expect(scope.canSeeWorkOrders).toBe(true);
      expect(scope.canSeeBuildings).toBe(true);
    }
  });

  it('scopes a facility manager to the buildings they manage', () => {
    const scope = resolveAnalyticsScope(
      actor({
        role: UserRole.FACILITY_MANAGER,
        managedBuildingIds: [BUILDING_A],
        buildingId: BUILDING_A,
      }),
    );

    expect(scope.audience).toBe('MANAGED_BUILDINGS');
    expect(scope.buildingIds).toEqual([BUILDING_A]);
    expect(scope.canSeeTechnicians).toBe(true);
  });

  it('falls back to the home building when the token carries no managed list', () => {
    const scope = resolveAnalyticsScope(
      actor({ role: UserRole.FACILITY_MANAGER, buildingId: BUILDING_B }),
    );

    expect(scope.buildingIds).toEqual([BUILDING_B]);
  });

  it('leaves a manager without buildings with an empty scope, never a wildcard', () => {
    const scope = resolveAnalyticsScope(
      actor({ role: UserRole.FACILITY_MANAGER, buildingId: null }),
    );

    expect(scope.buildingIds).toEqual([]);
    expect(workOrderScopeWhere(scope)).toEqual({ buildingId: { in: [] } });
  });

  it('limits a technician to their own work orders', () => {
    const scope = resolveAnalyticsScope(
      actor({ role: UserRole.TECHNICIAN, buildingId: BUILDING_A }),
    );

    expect(scope.audience).toBe('OWN_WORK_ORDERS');
    expect(scope.technicianId).toBe(USER_ID);
    expect(scope.canSeeRequests).toBe(false);
    expect(scope.canSeeBuildings).toBe(false);
    expect(workOrderScopeWhere(scope)).toEqual({ technicianId: USER_ID });
  });

  it('limits a requester to the requests they filed', () => {
    const scope = resolveAnalyticsScope(
      actor({ role: UserRole.REQUESTER, buildingId: BUILDING_A }),
    );

    expect(scope.audience).toBe('OWN_REQUESTS');
    expect(scope.requesterId).toBe(USER_ID);
    expect(scope.canSeeWorkOrders).toBe(false);
    expect(scope.canSeeTechnicians).toBe(false);
    expect(requestScopeWhere(scope)).toEqual({ createdById: USER_ID });
  });

  it('refuses a role with no analytics scope', () => {
    expect(() =>
      resolveAnalyticsScope(actor({ role: 'UNKNOWN' as UserRole })),
    ).toThrow(ForbiddenException);
  });

  it('pushes the building list into the SQL scope', () => {
    const params = new SqlParams();
    const conditions = new SqlConditions();
    applyWorkOrderScopeSql(
      conditions,
      params,
      resolveAnalyticsScope(
        actor({
          role: UserRole.FACILITY_MANAGER,
          managedBuildingIds: [BUILDING_A, BUILDING_B],
        }),
      ),
    );

    expect(conditions.text).toBe(
      'wo."buildingId" IN ($1, $2)',
    );
    expect(params.all).toEqual([BUILDING_A, BUILDING_B]);
  });

  it('uses FALSE for an empty building list so nothing leaks', () => {
    const params = new SqlParams();
    const conditions = new SqlConditions();
    applyWorkOrderScopeSql(
      conditions,
      params,
      resolveAnalyticsScope(
        actor({ role: UserRole.FACILITY_MANAGER, buildingId: null }),
      ),
    );

    expect(conditions.text).toBe('FALSE');
    expect(params.all).toEqual([]);
  });
});
