import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { MaintenanceCategory } from '../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../common/enums/maintenance-status.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import { WorkOrderStatus } from '../common/enums/work-order-status.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AnalyticsService } from './analytics.service.js';
import {
  BuildingAnalyticsQueryDto,
  MaintenanceRequestAnalyticsQueryDto,
  OverviewQueryDto,
  TechnicianAnalyticsQueryDto,
  TrendAnalyticsQueryDto,
  WorkOrderAnalyticsQueryDto,
} from './dto/analytics-query.dto.js';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const MANAGER_ID = '22222222-2222-4222-8222-222222222222';
const TECHNICIAN_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_TECHNICIAN_ID = '55555555-5555-4555-8555-555555555555';
const REQUESTER_ID = '44444444-4444-4444-8444-444444444444';
const BUILDING_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BUILDING_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function actor(overrides: Partial<AuthenticatedUser> = {}): AuthenticatedUser {
  return {
    id: ADMIN_ID,
    email: 'user@fixtrack.test',
    firstName: 'Test',
    lastName: 'User',
    role: UserRole.ADMIN,
    ...overrides,
  };
}

const admin = actor();
const manager = actor({
  id: MANAGER_ID,
  role: UserRole.FACILITY_MANAGER,
  buildingId: BUILDING_A,
  managedBuildingIds: [BUILDING_A],
});
const technician = actor({
  id: TECHNICIAN_ID,
  role: UserRole.TECHNICIAN,
  buildingId: BUILDING_A,
});
const requester = actor({
  id: REQUESTER_ID,
  role: UserRole.REQUESTER,
  buildingId: BUILDING_A,
});

function createPrismaMock() {
  return {
    maintenanceRequest: { groupBy: vi.fn(), count: vi.fn() },
    workOrder: { groupBy: vi.fn(), count: vi.fn() },
    building: { findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn() },
    user: { findFirst: vi.fn() },
    $queryRawUnsafe: vi.fn(),
  };
}

describe('AnalyticsService', () => {
  let service: AnalyticsService;
  let prisma: ReturnType<typeof createPrismaMock>;

  beforeEach(async () => {
    prisma = createPrismaMock();
    prisma.maintenanceRequest.groupBy.mockResolvedValue([]);
    prisma.maintenanceRequest.count.mockResolvedValue(0);
    prisma.workOrder.groupBy.mockResolvedValue([]);
    prisma.workOrder.count.mockResolvedValue(0);
    prisma.building.count.mockResolvedValue(0);
    prisma.building.findMany.mockResolvedValue([]);
    prisma.$queryRawUnsafe.mockResolvedValue([
      { averageResolutionSeconds: null, resolutionSampleSize: 0 },
    ]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnalyticsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(AnalyticsService);
  });

  describe('overview', () => {
    beforeEach(() => {
      prisma.maintenanceRequest.groupBy.mockResolvedValue([
        { status: MaintenanceStatus.OPEN, _count: { _all: 3 } },
        { status: MaintenanceStatus.ON_HOLD, _count: { _all: 1 } },
        { status: MaintenanceStatus.IN_PROGRESS, _count: { _all: 2 } },
        { status: MaintenanceStatus.RESOLVED, _count: { _all: 1 } },
        { status: MaintenanceStatus.CLOSED, _count: { _all: 4 } },
      ]);
      prisma.maintenanceRequest.count.mockResolvedValue(2);
      prisma.workOrder.groupBy.mockResolvedValue([
        { status: WorkOrderStatus.PENDING, _count: { _all: 2 } },
        { status: WorkOrderStatus.ASSIGNED, _count: { _all: 1 } },
        { status: WorkOrderStatus.WAITING_FOR_REVIEW, _count: { _all: 1 } },
        { status: WorkOrderStatus.IN_PROGRESS, _count: { _all: 3 } },
        { status: WorkOrderStatus.ON_HOLD, _count: { _all: 1 } },
        { status: WorkOrderStatus.COMPLETED, _count: { _all: 5 } },
        { status: WorkOrderStatus.CANCELLED, _count: { _all: 2 } },
      ]);
      prisma.workOrder.count.mockResolvedValue(3);
      prisma.$queryRawUnsafe.mockResolvedValue([
        { averageResolutionSeconds: 5400.6, resolutionSampleSize: 3 },
      ]);
    });

    it('derives request totals from the status counts', async () => {
      const result = await service.overview(new OverviewQueryDto(), admin);

      expect(result.maintenanceRequests).toMatchObject({
        total: 11,
        pending: 4,
        approved: 3,
        rejected: 2,
        closed: 4,
        resolved: 1,
      });
      expect(result.maintenanceRequests?.byStatus[MaintenanceStatus.OPEN]).toBe(3);
      expect(result.maintenanceRequests?.byStatus[MaintenanceStatus.RESOLVED]).toBe(1);
    });

    it('derives work order totals, overdue and resolution time', async () => {
      const result = await service.overview(new OverviewQueryDto(), admin);

      expect(result.workOrders).toMatchObject({
        total: 15,
        pending: 3,
        assigned: 1,
        inProgress: 3,
        onHold: 1,
        completed: 5,
        cancelled: 2,
        overdue: 3,
        averageResolutionSeconds: 5401,
        averageResolutionHours: 1.5,
        resolutionSampleSize: 3,
      });
    });

    it('documents totals only, without the breakdown maps', async () => {
      const result = await service.overview(new OverviewQueryDto(), admin);

      expect(result.workOrders).not.toHaveProperty('byStatus');
      expect(result.workOrders).not.toHaveProperty('byPriority');
    });

    it('counts an empty dataset as zero rather than failing', async () => {
      prisma.maintenanceRequest.groupBy.mockResolvedValue([]);
      prisma.maintenanceRequest.count.mockResolvedValue(0);
      prisma.workOrder.groupBy.mockResolvedValue([]);
      prisma.workOrder.count.mockResolvedValue(0);
      prisma.$queryRawUnsafe.mockResolvedValue([
        { averageResolutionSeconds: null, resolutionSampleSize: 0 },
      ]);

      const result = await service.overview(new OverviewQueryDto(), admin);

      expect(result.maintenanceRequests).toMatchObject({ total: 0, pending: 0, approved: 0 });
      expect(result.workOrders).toMatchObject({
        total: 0,
        overdue: 0,
        averageResolutionSeconds: null,
        averageResolutionHours: null,
        resolutionSampleSize: 0,
      });
    });

    it('applies the 30 day window to both tables', async () => {
      const result = await service.overview(new OverviewQueryDto(), admin);
      const window = new Date(result.period.to).getTime() - new Date(result.period.from).getTime();

      expect(result.period.preset).toBe('30d');
      expect(Math.round(window / 86_400_000)).toBeGreaterThanOrEqual(29);
      expect(prisma.workOrder.groupBy.mock.calls[0]?.[0].where.AND[1]).toMatchObject({
        createdAt: { gte: expect.any(Date), lte: expect.any(Date) },
      });
    });

    it('gives a technician work order numbers and no request block', async () => {
      const result = await service.overview(new OverviewQueryDto(), technician);

      expect(result.maintenanceRequests).toBeNull();
      expect(result.workOrders).not.toBeNull();
      expect(prisma.maintenanceRequest.groupBy).not.toHaveBeenCalled();
      expect(prisma.workOrder.groupBy.mock.calls[0]?.[0].where.AND[0]).toEqual({
        technicianId: TECHNICIAN_ID,
      });
    });

    it('gives a requester their own request numbers and no work order block', async () => {
      const result = await service.overview(new OverviewQueryDto(), requester);

      expect(result.workOrders).toBeNull();
      expect(prisma.workOrder.groupBy).not.toHaveBeenCalled();
      expect(prisma.maintenanceRequest.groupBy.mock.calls[0]?.[0].where.AND[0]).toEqual({
        createdById: REQUESTER_ID,
      });
    });

    it('refuses a building the manager does not run', async () => {
      const query = Object.assign(new OverviewQueryDto(), {
        buildingId: BUILDING_B,
      });

      await expect(service.overview(query, manager)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.maintenanceRequest.groupBy).not.toHaveBeenCalled();
    });

    it('confines a manager to their own buildings', async () => {
      await service.overview(new OverviewQueryDto(), manager);

      expect(prisma.workOrder.groupBy.mock.calls[0]?.[0].where.AND[0]).toEqual({
        buildingId: { in: [BUILDING_A] },
      });
    });

    it('checks that a building an administrator filters on exists', async () => {
      prisma.building.findUnique.mockResolvedValue(null);
      const query = Object.assign(new OverviewQueryDto(), {
        buildingId: BUILDING_B,
      });

      await expect(service.overview(query, admin)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('rejects an invalid date range before querying', async () => {
      const query = Object.assign(new OverviewQueryDto(), {
        period: 'custom' as const,
        from: '2026-11-10',
        to: '2026-11-01',
      });

      await expect(service.overview(query, admin)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.workOrder.groupBy).not.toHaveBeenCalled();
    });
  });

  describe('maintenanceRequests', () => {
    it('zero-fills the status breakdown and applies the filters', async () => {
      prisma.maintenanceRequest.groupBy.mockResolvedValue([
        { status: MaintenanceStatus.OPEN, _count: { _all: 6 } },
      ]);
      const query = Object.assign(new MaintenanceRequestAnalyticsQueryDto(), {
        period: '7d' as const,
        category: MaintenanceCategory.PLUMBING,
      });

      const result = await service.maintenanceRequests(query, manager);

      expect(result.data.total).toBe(6);
      expect(result.data.byStatus).toEqual({
        OPEN: 6,
        IN_PROGRESS: 0,
        ON_HOLD: 0,
        RESOLVED: 0,
        CLOSED: 0,
      });
      expect(prisma.maintenanceRequest.groupBy.mock.calls[0]?.[0].where.AND).toContainEqual(
        { category: MaintenanceCategory.PLUMBING },
      );
    });

    it('is refused to a technician', async () => {
      await expect(
        service.maintenanceRequests(new MaintenanceRequestAnalyticsQueryDto(), technician),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('workOrders', () => {
    it('reports the priority breakdown', async () => {
      prisma.workOrder.groupBy.mockImplementation(
        ({ by }: { by: string[] }) =>
          Promise.resolve(
            by.includes('priority')
              ? [{ priority: MaintenancePriority.HIGH, _count: { _all: 4 } }]
              : [{ status: WorkOrderStatus.COMPLETED, _count: { _all: 7 } }],
          ),
      );

      const result = await service.workOrders(new WorkOrderAnalyticsQueryDto(), admin);

      expect(result.data.byPriority).toMatchObject({
        LOW: 0,
        HIGH: 4,
        CRITICAL: 0,
      });
      expect(result.data.completed).toBe(7);
      expect(result.data.byStatus[WorkOrderStatus.COMPLETED]).toBe(7);
    });

    it('refuses a technician from another manager’s building', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      const query = Object.assign(new WorkOrderAnalyticsQueryDto(), {
        technicianId: OTHER_TECHNICIAN_ID,
      });

      await expect(service.workOrders(query, manager)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: {
          id: OTHER_TECHNICIAN_ID,
          role: UserRole.TECHNICIAN,
          deletedAt: null,
          buildingId: { in: [BUILDING_A] },
        },
        select: { id: true },
      });
    });

    it('accepts a technician inside the manager’s buildings', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: TECHNICIAN_ID });
      const query = Object.assign(new WorkOrderAnalyticsQueryDto(), {
        technicianId: TECHNICIAN_ID,
      });

      await service.workOrders(query, manager);

      expect(prisma.workOrder.groupBy.mock.calls[0]?.[0].where.AND).toContainEqual({
        technicianId: TECHNICIAN_ID,
      });
    });
  });

  describe('technicians', () => {
    const technicianRow = {
      technicianId: TECHNICIAN_ID,
      firstName: 'Marta',
      lastName: 'Klein',
      email: 'tech@fixtrack.local',
      buildingId: BUILDING_A,
      assignedWorkOrders: 24,
      completedWorkOrders: 18,
      pendingWorkOrders: 2,
      inProgressWorkOrders: 3,
      onHoldWorkOrders: 0,
      cancelledWorkOrders: 1,
      overdueWorkOrders: 2,
      averageResolutionSeconds: 5400.6,
      resolutionSampleSize: 18,
    };

    it('computes the completion rate and average resolution time', async () => {
      prisma.$queryRawUnsafe
        .mockResolvedValueOnce([{ total: 1 }])
        .mockResolvedValueOnce([technicianRow]);

      const result = await service.technicians(
        new TechnicianAnalyticsQueryDto(),
        manager,
      );

      expect(result.data[0]).toMatchObject({
        technicianId: TECHNICIAN_ID,
        assignedWorkOrders: 24,
        completedWorkOrders: 18,
        pendingWorkOrders: 2,
        inProgressWorkOrders: 3,
        overdueWorkOrders: 2,
        averageResolutionSeconds: 5401,
        averageResolutionHours: 1.5,
        resolutionSampleSize: 18,
        completionRate: 75,
      });
      expect(result.meta).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
    });

    it('aggregates with one grouped query instead of one per technician', async () => {
      prisma.$queryRawUnsafe
        .mockResolvedValueOnce([{ total: 2 }])
        .mockResolvedValueOnce([technicianRow, { ...technicianRow, technicianId: OTHER_TECHNICIAN_ID }]);

      await service.technicians(new TechnicianAnalyticsQueryDto(), manager);

      expect(prisma.$queryRawUnsafe).toHaveBeenCalledTimes(2);
      const [sql] = prisma.$queryRawUnsafe.mock.calls[1] ?? [];
      expect(sql).toContain('LEFT JOIN work_orders wo');
      expect(sql).toContain('GROUP BY u.id');
    });

    it('restricts the report to the manager’s buildings', async () => {
      prisma.$queryRawUnsafe
        .mockResolvedValueOnce([{ total: 1 }])
        .mockResolvedValueOnce([technicianRow]);

      await service.technicians(new TechnicianAnalyticsQueryDto(), manager);

      const [sql, ...values] = prisma.$queryRawUnsafe.mock.calls[1] ?? [];
      expect(sql).toContain('u."buildingId" IN (');
      expect(values).toContain(BUILDING_A);
    });

    it('paginates in the database', async () => {
      prisma.$queryRawUnsafe
        .mockResolvedValueOnce([{ total: 7 }])
        .mockResolvedValueOnce([technicianRow]);
      const query = Object.assign(new TechnicianAnalyticsQueryDto(), {
        page: 2,
        limit: 5,
      });

      const result = await service.technicians(query, manager);

      const [sql, ...values] = prisma.$queryRawUnsafe.mock.calls[1] ?? [];
      expect(sql).toContain('LIMIT $');
      // limit 5 and offset 5, both bound rather than interpolated.
      expect(values).toEqual(expect.arrayContaining([5, 5]));
      expect(result.meta).toEqual({ page: 2, limit: 5, total: 7, totalPages: 2 });
    });

    it('sorts by a whitelisted column only', async () => {
      prisma.$queryRawUnsafe
        .mockResolvedValueOnce([{ total: 1 }])
        .mockResolvedValueOnce([technicianRow]);
      const query = Object.assign(new TechnicianAnalyticsQueryDto(), {
        sortBy: 'completedWorkOrders' as const,
        sortOrder: 'desc' as const,
      });

      await service.technicians(query, manager);

      const [sql] = prisma.$queryRawUnsafe.mock.calls[1] ?? [];
      expect(sql).toContain('ORDER BY "completedWorkOrders" DESC NULLS LAST');
    });

    it('limits a technician to their own row', async () => {
      prisma.$queryRawUnsafe
        .mockResolvedValueOnce([{ total: 1 }])
        .mockResolvedValueOnce([technicianRow]);

      await service.technicians(new TechnicianAnalyticsQueryDto(), technician);

      const [sql, ...values] = prisma.$queryRawUnsafe.mock.calls[1] ?? [];
      expect(sql).toContain('u.id = $');
      expect(values).toContain(TECHNICIAN_ID);
    });

    it('refuses another technician’s performance', async () => {
      const query = Object.assign(new TechnicianAnalyticsQueryDto(), {
        technicianId: OTHER_TECHNICIAN_ID,
      });

      await expect(service.technicians(query, technician)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
    });

    it('reports an empty page when nobody is in scope', async () => {
      prisma.$queryRawUnsafe.mockResolvedValueOnce([{ total: 0 }]);

      const result = await service.technicians(
        new TechnicianAnalyticsQueryDto(),
        manager,
      );

      expect(result.data).toEqual([]);
      expect(result.meta).toEqual({ page: 1, limit: 20, total: 0, totalPages: 0 });
      expect(prisma.$queryRawUnsafe).toHaveBeenCalledTimes(1);
    });

    it('reports a 0 rate for a technician with no assigned work', async () => {
      prisma.$queryRawUnsafe.mockResolvedValueOnce([{ total: 1 }]).mockResolvedValueOnce([
        {
          ...technicianRow,
          assignedWorkOrders: 0,
          completedWorkOrders: 0,
          averageResolutionSeconds: null,
          resolutionSampleSize: 0,
        },
      ]);

      const result = await service.technicians(
        new TechnicianAnalyticsQueryDto(),
        manager,
      );

      expect(result.data[0]).toMatchObject({
        completionRate: 0,
        averageResolutionSeconds: null,
      });
    });
  });

  describe('categories and priorities', () => {
    it('zero-fills every category and computes shares', async () => {
      prisma.maintenanceRequest.groupBy.mockResolvedValue([
        { category: MaintenanceCategory.ELECTRICAL, _count: { _all: 3 } },
        { category: MaintenanceCategory.PLUMBING, _count: { _all: 1 } },
      ]);

      const result = await service.categories(
        new MaintenanceRequestAnalyticsQueryDto(),
        admin,
      );

      expect(result.total).toBe(4);
      expect(result.data).toHaveLength(8);
      expect(result.data[0]).toEqual({
        category: MaintenanceCategory.ELECTRICAL,
        count: 3,
        percentage: 75,
      });
      expect(
        result.data.find((entry) => entry.category === MaintenanceCategory.HVAC),
      ).toEqual({ category: MaintenanceCategory.HVAC, count: 0, percentage: 0 });
    });

    it('zero-fills every priority and computes shares', async () => {
      prisma.maintenanceRequest.groupBy.mockResolvedValue([
        { priority: MaintenancePriority.CRITICAL, _count: { _all: 1 } },
        { priority: MaintenancePriority.LOW, _count: { _all: 3 } },
      ]);

      const result = await service.priorities(
        new MaintenanceRequestAnalyticsQueryDto(),
        admin,
      );

      expect(result.total).toBe(4);
      expect(result.data).toHaveLength(4);
      expect(result.data[0]).toEqual({
        priority: MaintenancePriority.LOW,
        count: 3,
        percentage: 75,
      });
    });

    it('is refused to a technician', async () => {
      await expect(
        service.categories(new MaintenanceRequestAnalyticsQueryDto(), technician),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('buildings', () => {
    beforeEach(() => {
      prisma.building.count.mockResolvedValue(1);
      prisma.building.findMany.mockResolvedValue([
        { id: BUILDING_A, name: 'Maple Tower', code: 'MPL' },
      ]);
      prisma.maintenanceRequest.groupBy.mockImplementation(
        ({ by }: { by: string[] }) =>
          Promise.resolve(
            by.includes('category')
              ? [
                  { buildingId: BUILDING_A, category: MaintenanceCategory.PLUMBING, _count: { _all: 5 } },
                  { buildingId: BUILDING_A, category: MaintenanceCategory.HVAC, _count: { _all: 2 } },
                  { buildingId: BUILDING_A, category: MaintenanceCategory.ELECTRICAL, _count: { _all: 2 } },
                  { buildingId: BUILDING_A, category: MaintenanceCategory.CLEANING, _count: { _all: 1 } },
                  { buildingId: BUILDING_A, category: MaintenanceCategory.OTHER, _count: { _all: 0 } },
                ]
              : [
                  { buildingId: BUILDING_A, status: MaintenanceStatus.OPEN, _count: { _all: 2 } },
                  { buildingId: BUILDING_A, status: MaintenanceStatus.ON_HOLD, _count: { _all: 1 } },
                  { buildingId: BUILDING_A, status: MaintenanceStatus.RESOLVED, _count: { _all: 2 } },
                ],
          ),
      );
      prisma.workOrder.groupBy.mockImplementation(
        ({ by }: { by: string[] }) =>
          Promise.resolve(
            by.length === 1
              ? [{ buildingId: BUILDING_A, _count: { _all: 4 } }]
              : [
                  { buildingId: BUILDING_A, status: WorkOrderStatus.PENDING, _count: { _all: 1 } },
                  { buildingId: BUILDING_A, status: WorkOrderStatus.ASSIGNED, _count: { _all: 1 } },
                  { buildingId: BUILDING_A, status: WorkOrderStatus.IN_PROGRESS, _count: { _all: 1 } },
                  { buildingId: BUILDING_A, status: WorkOrderStatus.COMPLETED, _count: { _all: 6 } },
                ],
          ),
      );
      prisma.$queryRawUnsafe.mockResolvedValue([
        { buildingId: BUILDING_A, averageResolutionSeconds: 3600, resolutionSampleSize: 2 },
      ]);
    });

    it('reports per-building totals, resolution time and top categories', async () => {
      const result = await service.buildings(new BuildingAnalyticsQueryDto(), admin);

      expect(result.data[0]).toMatchObject({
        buildingId: BUILDING_A,
        name: 'Maple Tower',
        totalRequests: 5,
        pendingRequests: 3,
        totalWorkOrders: 9,
        completedWorkOrders: 6,
        pendingWorkOrders: 2,
        overdueWorkOrders: 4,
        averageResolutionSeconds: 3600,
        averageResolutionHours: 1,
        resolutionSampleSize: 2,
      });
      expect(result.data[0]?.topCategories).toEqual([
        { category: MaintenanceCategory.PLUMBING, count: 5 },
        { category: MaintenanceCategory.ELECTRICAL, count: 2 },
        { category: MaintenanceCategory.HVAC, count: 2 },
      ]);
    });

    it('lists only the buildings in scope', async () => {
      await service.buildings(new BuildingAnalyticsQueryDto(), manager);

      expect(prisma.building.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: [BUILDING_A] } },
        }),
      );
    });

    it('skips the aggregate queries when the page is empty', async () => {
      prisma.building.count.mockResolvedValue(0);
      prisma.building.findMany.mockResolvedValue([]);

      const result = await service.buildings(new BuildingAnalyticsQueryDto(), admin);

      expect(result.data).toEqual([]);
      expect(prisma.maintenanceRequest.groupBy).not.toHaveBeenCalled();
      expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
    });

    it('is refused to a technician', async () => {
      await expect(
        service.buildings(new BuildingAnalyticsQueryDto(), technician),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('trends', () => {
    const query = () =>
      Object.assign(new TrendAnalyticsQueryDto(), {
        period: 'custom' as const,
        from: '2026-11-01',
        to: '2026-11-03',
        interval: 'day' as const,
      });

    beforeEach(() => {
      prisma.$queryRawUnsafe.mockImplementation((sql: string) => {
        if (sql.includes('FROM maintenance_requests r')) {
          return Promise.resolve([{ bucket: '2026-11-01', count: 2 }]);
        }

        if (sql.includes('wo."completedAt" AT TIME ZONE')) {
          return Promise.resolve([{ bucket: '2026-11-02', count: 4 }]);
        }

        return Promise.resolve([{ bucket: '2026-11-02', count: 1 }]);
      });
    });

    it('zero-fills the buckets so a chart stays continuous', async () => {
      const result = await service.trends(query(), admin);

      expect(result.interval).toBe('day');
      expect(result.requests).toEqual([
        { bucket: '2026-11-01', created: 2 },
        { bucket: '2026-11-02', created: 0 },
        { bucket: '2026-11-03', created: 0 },
      ]);
      expect(result.workOrders).toEqual([
        { bucket: '2026-11-01', created: 0, completed: 0 },
        { bucket: '2026-11-02', created: 1, completed: 4 },
        { bucket: '2026-11-03', created: 0, completed: 0 },
      ]);
    });

    it('counts completions by completedAt, in the requested timezone', async () => {
      await service.trends(query(), admin);

      const completedCall = prisma.$queryRawUnsafe.mock.calls.find(([sql]) =>
        String(sql).includes('wo."completedAt" AT TIME ZONE'),
      );
      expect(completedCall?.[0]).toContain('date_trunc');
      expect(completedCall?.[0]).toContain('AT TIME ZONE $');
    });

    it('gives a technician work order trends only', async () => {
      const result = await service.trends(query(), technician);

      expect(result.requests).toBeNull();
      expect(result.workOrders).not.toBeNull();
    });

    it('gives a requester request trends only', async () => {
      const result = await service.trends(query(), requester);

      expect(result.requests).not.toBeNull();
      expect(result.workOrders).toBeNull();
    });

    it('refuses a range with too many buckets', async () => {
      const wide = Object.assign(new TrendAnalyticsQueryDto(), {
        period: 'custom' as const,
        from: '2020-01-01',
        to: '2026-01-01',
        interval: 'day' as const,
      });

      await expect(service.trends(wide, admin)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });
});
