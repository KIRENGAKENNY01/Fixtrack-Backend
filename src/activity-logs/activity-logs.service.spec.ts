import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ActivityAction } from '../common/enums/activity-action.enum.js';
import { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ActivityLogsService } from './activity-logs.service.js';
import type { QueryActivityLogsDto } from './dto/query-activity-logs.dto.js';

const BUILDING_A = '11111111-1111-4111-8111-111111111111';
const BUILDING_B = '22222222-2222-4222-8222-222222222222';
const LOG_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR_ID = '44444444-4444-4444-8444-444444444444';

function buildRow(overrides: Record<string, unknown> = {}) {
  return {
    id: LOG_ID,
    action: ActivityAction.WORK_ORDER_COMPLETED,
    entityType: ActivityEntityType.WORK_ORDER,
    entityId: '55555555-5555-4555-8555-555555555555',
    buildingId: BUILDING_A,
    description: 'Completed work order "Leaking mixer"',
    actorId: ACTOR_ID,
    actorEmail: 'manager@fixtrack.test',
    actorName: 'Mo Manager',
    actorRole: UserRole.FACILITY_MANAGER,
    previousValues: { status: 'IN_PROGRESS', password: 'old-hash' },
    newValues: { status: 'COMPLETED', refreshToken: 'token-value' },
    metadata: { changedFields: ['status'] },
    ipAddress: '196.25.1.10',
    userAgent: 'Mozilla/5.0 Test',
    createdAt: new Date('2026-11-29T10:00:00.000Z'),
    ...overrides,
  };
}

function createPrismaMock() {
  return {
    activityLog: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      createMany: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };
}

const managerA: AuthenticatedUser = {
  id: ACTOR_ID,
  email: 'manager@fixtrack.test',
  firstName: 'Mo',
  lastName: 'Manager',
  role: UserRole.FACILITY_MANAGER,
  buildingId: BUILDING_A,
  managedBuildingIds: [BUILDING_A],
};

const admin: AuthenticatedUser = {
  id: 'admin-id',
  email: 'admin@fixtrack.test',
  firstName: 'Ada',
  lastName: 'Admin',
  role: UserRole.ADMIN,
};

function buildQuery(overrides: Partial<QueryActivityLogsDto> = {}): QueryActivityLogsDto {
  return {
    page: 1,
    limit: 20,
    sortOrder: 'desc',
    ...overrides,
  } as QueryActivityLogsDto;
}

describe('ActivityLogsService', () => {
  let service: ActivityLogsService;
  let prisma: ReturnType<typeof createPrismaMock>;

  beforeEach(async () => {
    prisma = createPrismaMock();
    prisma.activityLog.count.mockResolvedValue(0);
    prisma.activityLog.findMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ActivityLogsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(ActivityLogsService);
  });

  describe('findAll', () => {
    it('scopes a facility manager to the buildings they run', async () => {
      await service.findAll(buildQuery(), managerA);

      const where = prisma.activityLog.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({ buildingId: { in: [BUILDING_A] } });
    });

    it('does not scope an administrator', async () => {
      await service.findAll(buildQuery(), admin);

      const where = prisma.activityLog.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({});
      expect(where.AND).not.toContainEqual({
        buildingId: { in: expect.anything() },
      });
    });

    it('scopes a technician to their own rows', async () => {
      await service.findAll(
        buildQuery(),
        { ...managerA, role: UserRole.TECHNICIAN },
      );

      const where = prisma.activityLog.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({ actorId: ACTOR_ID });
    });

    it('applies action, actor, entity and building filters', async () => {
      await service.findAll(
        buildQuery({
          action: ActivityAction.WORK_ORDER_COMPLETED,
          actorId: ACTOR_ID,
          entityType: ActivityEntityType.WORK_ORDER,
          entityId: LOG_ID,
        }),
        admin,
      );

      const where = prisma.activityLog.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({
        action: ActivityAction.WORK_ORDER_COMPLETED,
      });
      expect(where.AND).toContainEqual({ actorId: ACTOR_ID });
      expect(where.AND).toContainEqual({
        entityType: ActivityEntityType.WORK_ORDER,
      });
      expect(where.AND).toContainEqual({ entityId: LOG_ID });
    });

    it('applies an inclusive date range on createdAt', async () => {
      await service.findAll(
        buildQuery({
          from: '2026-11-01T00:00:00.000Z',
          to: '2026-11-30T23:59:59.000Z',
        }),
        admin,
      );

      const where = prisma.activityLog.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({
        createdAt: {
          gte: new Date('2026-11-01T00:00:00.000Z'),
          lte: new Date('2026-11-30T23:59:59.000Z'),
        },
      });
    });

    it('rejects a range that starts after it ends', async () => {
      await expect(
        service.findAll(
          buildQuery({
            from: '2026-11-30T00:00:00.000Z',
            to: '2026-11-01T00:00:00.000Z',
          }),
          admin,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.activityLog.findMany).not.toHaveBeenCalled();
    });

    it('refuses a building filter outside the manager scope', async () => {
      await expect(
        service.findAll(buildQuery({ buildingId: BUILDING_B }), managerA),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('paginates newest first with a stable tie-break', async () => {
      prisma.activityLog.count.mockResolvedValue(45);
      prisma.activityLog.findMany.mockResolvedValue([buildRow()]);

      const result = await service.findAll(
        buildQuery({ page: 3, limit: 10 }),
        admin,
      );

      expect(prisma.activityLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 20,
          take: 10,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      );
      expect(result.meta).toEqual({
        page: 3,
        limit: 10,
        total: 45,
        totalPages: 5,
      });
      expect(result.data).toHaveLength(1);
    });

    it('sorts oldest first when asked', async () => {
      await service.findAll(buildQuery({ sortOrder: 'asc' }), admin);

      expect(prisma.activityLog.findMany.mock.calls[0][0].orderBy).toEqual([
        { createdAt: 'asc' },
        { id: 'asc' },
      ]);
    });

    it('returns an empty page for an empty dataset', async () => {
      const result = await service.findAll(buildQuery(), managerA);

      expect(result.data).toEqual([]);
      expect(result.meta.total).toBe(0);
      expect(result.meta.totalPages).toBe(0);
    });
  });

  describe('findOne', () => {
    it('returns the row with its actor snapshot', async () => {
      prisma.activityLog.findUnique.mockResolvedValue(buildRow());

      const result = await service.findOne(LOG_ID, admin);

      expect(result.actor).toEqual({
        id: ACTOR_ID,
        email: 'manager@fixtrack.test',
        name: 'Mo Manager',
        role: UserRole.FACILITY_MANAGER,
      });
      expect(result.createdAt).toEqual(new Date('2026-11-29T10:00:00.000Z'));
    });

    it('redacts credentials again on the way out', async () => {
      prisma.activityLog.findUnique.mockResolvedValue(buildRow());

      const serialized = JSON.stringify(await service.findOne(LOG_ID, admin));

      expect(serialized).not.toContain('old-hash');
      expect(serialized).not.toContain('token-value');
    });

    it('throws NotFound for an unknown row', async () => {
      prisma.activityLog.findUnique.mockResolvedValue(null);

      await expect(service.findOne(LOG_ID, admin)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('refuses a row from another building', async () => {
      prisma.activityLog.findUnique.mockResolvedValue(
        buildRow({ buildingId: BUILDING_B }),
      );

      await expect(service.findOne(LOG_ID, managerA)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('allows a row from a building the manager runs', async () => {
      prisma.activityLog.findUnique.mockResolvedValue(buildRow());

      await expect(service.findOne(LOG_ID, managerA)).resolves.toMatchObject({
        id: LOG_ID,
      });
    });
  });

  describe('scoped listings', () => {
    it('filters the entity history by type and id', async () => {
      await service.findForEntity(
        ActivityEntityType.MAINTENANCE_REQUEST,
        LOG_ID,
        buildQuery(),
        admin,
      );

      const where = prisma.activityLog.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({
        entityType: ActivityEntityType.MAINTENANCE_REQUEST,
        entityId: LOG_ID,
      });
    });

    it('filters a user history by actor', async () => {
      await service.findForUser(ACTOR_ID, buildQuery(), managerA);

      const where = prisma.activityLog.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({ actorId: ACTOR_ID });
      expect(where.AND).toContainEqual({ buildingId: { in: [BUILDING_A] } });
    });

    it('lets a manager read their own building', async () => {
      await expect(
        service.findForBuilding(BUILDING_A, buildQuery(), managerA),
      ).resolves.toMatchObject({ data: [] });

      const where = prisma.activityLog.findMany.mock.calls[0][0].where;
      expect(where.AND).toContainEqual({ buildingId: BUILDING_A });
    });

    it('refuses another building', async () => {
      await expect(
        service.findForBuilding(BUILDING_B, buildQuery(), managerA),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.activityLog.findMany).not.toHaveBeenCalled();
    });
  });

  describe('append-only', () => {
    it('exposes no way to change or remove a row', () => {
      expect((service as unknown as Record<string, unknown>).update).toBeUndefined();
      expect((service as unknown as Record<string, unknown>).delete).toBeUndefined();
      expect((service as unknown as Record<string, unknown>).remove).toBeUndefined();
    });
  });
});
