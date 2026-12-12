import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import {
  activityLogScopeWhere,
  assertActivityLogVisible,
  assertCanReadBuilding,
  resolveActivityLogScope,
} from './activity-log-scope.js';

function actor(overrides: Partial<AuthenticatedUser> = {}): AuthenticatedUser {
  return {
    id: 'actor-id',
    email: 'actor@fixtrack.test',
    firstName: 'A',
    lastName: 'Actor',
    role: UserRole.FACILITY_MANAGER,
    ...overrides,
  };
}

describe('activity log scope', () => {
  it('gives ADMIN the whole platform, matching the rest of the API', () => {
    const scope = resolveActivityLogScope(actor({ role: UserRole.ADMIN }));

    expect(scope.all).toBe(true);
    expect(activityLogScopeWhere(scope)).toEqual({});
  });

  it('limits a FACILITY_MANAGER to the buildings they run', () => {
    const scope = resolveActivityLogScope(
      actor({ managedBuildingIds: ['building-a', 'building-b'] }),
    );

    expect(scope.all).toBe(false);
    expect(activityLogScopeWhere(scope)).toEqual({
      buildingId: { in: ['building-a', 'building-b'] },
    });
  });

  it('falls back to the home building when the token lists none', () => {
    const scope = resolveActivityLogScope(actor({ buildingId: 'building-a' }));

    expect(scope.buildingIds).toEqual(['building-a']);
  });

  it('matches nothing when a manager runs no building', () => {
    const scope = resolveActivityLogScope(actor({ buildingId: null }));

    expect(activityLogScopeWhere(scope)).toEqual({ buildingId: { in: [] } });
  });

  it.each([UserRole.TECHNICIAN, UserRole.REQUESTER])(
    'scopes %s to their own rows',
    (role) => {
      const scope = resolveActivityLogScope(actor({ role, id: 'actor-id' }));
      expect(scope.all).toBe(false);
      expect(activityLogScopeWhere(scope)).toEqual({ actorId: 'actor-id' });
    },
  );

  it('refuses a building outside the manager scope', () => {
    const scope = resolveActivityLogScope(
      actor({ managedBuildingIds: ['building-a'] }),
    );

    expect(() => assertCanReadBuilding(scope, 'building-b')).toThrow(
      ForbiddenException,
    );
    expect(() => assertCanReadBuilding(scope, 'building-a')).not.toThrow();
  });

  it('hides a row that belongs to no building from a manager', () => {
    const scope = resolveActivityLogScope(
      actor({ managedBuildingIds: ['building-a'] }),
    );

    expect(() =>
      assertActivityLogVisible(scope, { buildingId: null }),
    ).toThrow(ForbiddenException);
    expect(() =>
      assertActivityLogVisible(scope, { buildingId: 'building-a' }),
    ).not.toThrow();
  });
});
