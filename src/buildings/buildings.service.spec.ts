import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditLogService } from '../activity-logs/audit-log.service.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { BuildingDetail } from './building-select.js';
import { BuildingsService } from './buildings.service.js';

const BUILDING_ID = '11111111-1111-4111-8111-111111111111';
const MANAGER_ID = '66666666-6666-4666-8666-666666666666';

const admin: AuthenticatedUser = {
  id: '88888888-8888-4888-8888-888888888888',
  email: 'admin@fixtrack.test',
  firstName: 'Ada',
  lastName: 'Admin',
  role: UserRole.ADMIN,
};

const facilityManager: AuthenticatedUser = {
  id: MANAGER_ID,
  email: 'manager@fixtrack.test',
  firstName: 'Mo',
  lastName: 'Manager',
  role: UserRole.FACILITY_MANAGER,
  buildingId: BUILDING_ID,
};

const requester: AuthenticatedUser = {
  id: '44444444-4444-4444-8444-444444444444',
  email: 'requester@fixtrack.test',
  firstName: 'Rudo',
  lastName: 'Chari',
  role: UserRole.REQUESTER,
  buildingId: BUILDING_ID,
};

function buildBuilding(overrides: Partial<BuildingDetail> = {}): BuildingDetail {
  return {
    id: BUILDING_ID,
    name: 'Maple Tower',
    code: 'MPL',
    address: '12 Maple Street',
    managerId: MANAGER_ID,
    manager: {
      id: MANAGER_ID,
      firstName: 'Maya',
      lastName: 'Mokoena',
      email: 'manager@fixtrack.local',
    },
    createdAt: new Date('2026-01-01T08:00:00.000Z'),
    updatedAt: new Date('2026-01-01T08:00:00.000Z'),
    ...overrides,
  };
}

function createPrismaMock() {
  const mock = {
    building: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    user: {
      findFirst: vi.fn(),
      // Prisma reports how many rows an updateMany touched.
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    activityLog: {
      create: vi.fn(),
      createMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  mock.$transaction.mockImplementation((input: unknown) =>
    typeof input === 'function'
      ? (input as (tx: typeof mock) => Promise<unknown>)(mock)
      : Promise.all(input as Promise<unknown>[]),
  );

  return mock;
}

function createAuditMock() {
  return {
    prepare: vi.fn((input: Record<string, unknown>) => ({ ...input })),
    prepareMany: vi.fn((inputs: Record<string, unknown>[]) => inputs),
    record: vi.fn(),
    recordMany: vi.fn(),
    recordBestEffort: vi.fn(),
  };
}

describe('BuildingsService', () => {
  let service: BuildingsService;
  let prisma: ReturnType<typeof createPrismaMock>;

  beforeEach(async () => {
    prisma = createPrismaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BuildingsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditLogService, useValue: createAuditMock() },
      ],
    }).compile();

    service = module.get(BuildingsService);
  });

  describe('create', () => {
    it('creates a building with its facility manager', async () => {
      prisma.user.findFirst.mockResolvedValue({
        id: MANAGER_ID,
        buildingId: null,
      });
      prisma.building.create.mockResolvedValue(buildBuilding());

      const result = await service.create(
        {
          name: 'Maple Tower',
          code: 'MPL',
          address: '12 Maple Street',
          managerId: MANAGER_ID,
        },
        admin,
      );

      expect(prisma.building.create.mock.calls[0]?.[0].data).toEqual({
        name: 'Maple Tower',
        code: 'MPL',
        address: '12 Maple Street',
        managerId: MANAGER_ID,
      });
      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { id: MANAGER_ID, buildingId: null },
        data: { buildingId: BUILDING_ID },
      });
      expect(result.id).toBe(BUILDING_ID);
    });

    it('creates a building without a manager', async () => {
      prisma.building.create.mockResolvedValue(
        buildBuilding({ managerId: null, manager: null }),
      );

      await service.create({ name: 'Oak Annex', code: 'OAK' }, admin);

      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
      expect(prisma.building.create.mock.calls[0]?.[0].data.managerId).toBeNull();
    });

    it('reports a duplicate building code as a conflict', async () => {
      prisma.building.create.mockRejectedValue({ code: 'P2002' });

      await expect(
        service.create({ name: 'Maple Tower', code: 'MPL' }, admin),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses an account that is not an active facility manager', async () => {
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(
        service.create(
          { name: 'Maple Tower', code: 'MPL', managerId: requester.id },
          admin,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.building.create).not.toHaveBeenCalled();
    });

    it('refuses a facility manager creating a building', async () => {
      await expect(
        service.create({ name: 'Maple Tower', code: 'MPL' }, facilityManager),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.building.create).not.toHaveBeenCalled();
    });
  });

  describe('assignManager', () => {
    it('stores the manager on the building', async () => {
      prisma.building.findUnique.mockResolvedValue({ id: BUILDING_ID });
      prisma.user.findFirst.mockResolvedValue({ id: MANAGER_ID, buildingId: null });
      prisma.building.update.mockResolvedValue(buildBuilding());

      await service.assignManager(
        BUILDING_ID,
        { managerId: MANAGER_ID },
        admin,
      );

      expect(prisma.building.update).toHaveBeenCalledWith({
        where: { id: BUILDING_ID },
        data: { managerId: MANAGER_ID },
        select: expect.anything(),
      });
      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { id: MANAGER_ID, buildingId: null },
        data: { buildingId: BUILDING_ID },
      });
    });

    it('unassigns a manager with null and keeps the account untouched', async () => {
      prisma.building.findUnique.mockResolvedValue({ id: BUILDING_ID });
      prisma.building.update.mockResolvedValue(
        buildBuilding({ managerId: null, manager: null }),
      );

      await service.assignManager(BUILDING_ID, { managerId: null }, admin);

      expect(prisma.building.update.mock.calls[0]?.[0].data).toEqual({
        managerId: null,
      });
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
    });

    it('throws NotFound for an unknown building', async () => {
      prisma.building.findUnique.mockResolvedValue(null);

      await expect(
        service.assignManager(BUILDING_ID, { managerId: null }, admin),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses a facility manager reassigning a building', async () => {
      await expect(
        service.assignManager(BUILDING_ID, { managerId: MANAGER_ID }, facilityManager),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.building.update).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('lets an administrator list every building', async () => {
      prisma.building.findMany.mockResolvedValue([buildBuilding()]);

      await service.findAll(admin);

      expect(prisma.building.findMany.mock.calls[0]?.[0].where).toEqual({});
    });

    it('scopes a facility manager to the buildings they run', async () => {
      prisma.building.findMany.mockResolvedValue([]);

      await service.findAll(facilityManager);

      expect(prisma.building.findMany.mock.calls[0]?.[0].where).toEqual({
        id: { in: [BUILDING_ID] },
      });
    });

    it('scopes a requester to their own building', async () => {
      prisma.building.findMany.mockResolvedValue([buildBuilding()]);

      await service.findAll(requester);

      expect(prisma.building.findMany.mock.calls[0]?.[0].where).toEqual({
        id: BUILDING_ID,
      });
    });

    it('returns nothing for an account with no building', async () => {
      prisma.building.findMany.mockResolvedValue([]);

      await service.findAll({ ...requester, buildingId: null });

      expect(prisma.building.findMany.mock.calls[0]?.[0].where).toEqual({
        id: { in: [] },
      });
    });
  });
});
