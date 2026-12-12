import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuditLogService } from '../activity-logs/audit-log.service.js';
import { ActivityAction } from '../common/enums/activity-action.enum.js';
import { MaintenanceCategory } from '../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../common/enums/maintenance-status.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { STORAGE_SERVICE } from '../common/storage/storage.interface.js';
import { DomainEventsService } from '../notifications/domain/domain-events.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto.js';
import { QueryMaintenanceRequestsDto } from './dto/query-maintenance-requests.dto.js';
import type {
  MaintenanceImageMeta,
  MaintenanceRequestDetail,
  RequestAccessRow,
} from './maintenance-request-select.js';
import { MaintenanceRequestsService } from './maintenance-requests.service.js';

const BUILDING_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_BUILDING_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';
const REQUESTER_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_REQUESTER_ID = '55555555-5555-4555-8555-555555555555';
const MANAGER_ID = '66666666-6666-4666-8666-666666666666';
const TECHNICIAN_ID = '77777777-7777-4777-8777-777777777777';
const ADMIN_ID = '88888888-8888-4888-8888-888888888888';
const IMAGE_ID = '99999999-9999-4999-8999-999999999999';

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
]);

function buildActor(
  overrides: Partial<AuthenticatedUser> & Pick<AuthenticatedUser, 'id' | 'role'>,
): AuthenticatedUser {
  return {
    email: `${overrides.id}@fixtrack.test`,
    firstName: 'Test',
    lastName: 'User',
    buildingId: BUILDING_ID,
    ...overrides,
  };
}

const requester = buildActor({ id: REQUESTER_ID, role: UserRole.REQUESTER });
const otherRequester = buildActor({
  id: OTHER_REQUESTER_ID,
  role: UserRole.REQUESTER,
});
const manager = buildActor({ id: MANAGER_ID, role: UserRole.FACILITY_MANAGER });
const otherManager = buildActor({
  id: 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  role: UserRole.FACILITY_MANAGER,
  buildingId: OTHER_BUILDING_ID,
});
const technician = buildActor({ id: TECHNICIAN_ID, role: UserRole.TECHNICIAN });
const admin = buildActor({
  id: ADMIN_ID,
  role: UserRole.ADMIN,
  buildingId: null,
});

function buildRequest(
  overrides: Partial<MaintenanceRequestDetail> = {},
): MaintenanceRequestDetail {
  return {
    id: REQUEST_ID,
    title: 'Leaking pipe in the bathroom',
    description: 'Water is pooling under the sink.',
    category: MaintenanceCategory.PLUMBING,
    priority: MaintenancePriority.MEDIUM,
    status: MaintenanceStatus.OPEN,
    createdById: REQUESTER_ID,
    buildingId: BUILDING_ID,
    assignedTechnicianId: null,
    createdAt: new Date('2026-01-01T08:00:00.000Z'),
    updatedAt: new Date('2026-01-01T08:00:00.000Z'),
    createdBy: {
      id: REQUESTER_ID,
      firstName: 'Rudo',
      lastName: 'Chari',
      email: 'requester@fixtrack.test',
      role: UserRole.REQUESTER,
    },
    assignedTechnician: null,
    building: { id: BUILDING_ID, name: 'Maple Tower', code: 'MPL' },
    images: [],
    ...overrides,
  };
}

/** The small projection used for authorization decisions. */
function buildAccessRow(
  overrides: Partial<RequestAccessRow> = {},
): RequestAccessRow {
  const request = buildRequest();
  return {
    id: request.id,
    createdById: request.createdById,
    buildingId: request.buildingId,
    assignedTechnicianId: request.assignedTechnicianId,
    status: request.status,
    ...overrides,
  };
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

function createPrismaMock() {
  const tx = {
    maintenanceRequest: { create: vi.fn() },
    outboxEvent: { create: vi.fn() },
  };

  return {
    maintenanceRequest: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    maintenanceImage: {
      createMany: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    building: { findUnique: vi.fn() },
    user: { findFirst: vi.fn() },
    workOrder: { findFirst: vi.fn() },
    maintenanceRequestComment: { create: vi.fn(), findMany: vi.fn() },
    activityLog: { create: vi.fn().mockResolvedValue({ id: 'log-1' }) },
    outboxEvent: { create: vi.fn().mockResolvedValue({ id: 'outbox-1' }) },
    // The service commits a write together with the outbox event it implies.
    $transaction: vi.fn((input: unknown) =>
      Array.isArray(input)
        ? Promise.all(input)
        : (input as (client: typeof tx) => unknown)(tx),
    ),
    tx,
  };
}

function createEventsMock() {
  return {
    prepare: vi.fn((event: { type: string; payload: object }) => ({
      id: `event-${event.type}`,
      data: { id: `event-${event.type}`, ...event },
    })),
    publish: vi.fn().mockResolvedValue(true),
  };
}

const imageMeta: MaintenanceImageMeta = {
  id: IMAGE_ID,
  imageUrl: `/maintenance-requests/${REQUEST_ID}/images/${IMAGE_ID}/content`,
  originalFilename: 'leak.png',
  mimeType: 'image/png',
  fileSize: 12,
  createdAt: new Date('2026-01-02T08:00:00.000Z'),
};

describe('MaintenanceRequestsService', () => {
  let service: MaintenanceRequestsService;
  let prisma: ReturnType<typeof createPrismaMock>;
  let storage: {
    save: ReturnType<typeof vi.fn>;
    open: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    prisma = createPrismaMock();
    storage = { save: vi.fn(), open: vi.fn(), remove: vi.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MaintenanceRequestsService,
        { provide: PrismaService, useValue: prisma },
        { provide: DomainEventsService, useValue: createEventsMock() },
        { provide: STORAGE_SERVICE, useValue: storage },
        { provide: AuditLogService, useValue: createAuditMock() },
      ],
    }).compile();

    service = module.get(MaintenanceRequestsService);

    storage.save.mockImplementation(
      async ({ extension }: { extension: string }) => ({
        key: `0f8fad5b-d9cb-469f-a165-70867728950e.${extension}`,
        size: 12,
      }),
    );
    storage.remove.mockResolvedValue(undefined);
  });

  describe('create', () => {
    const buildCreateDto = (
      overrides: Partial<CreateMaintenanceRequestDto> = {},
    ): CreateMaintenanceRequestDto => ({
      title: 'Leaking pipe in the bathroom',
      description: 'Water is pooling under the sink.',
      category: MaintenanceCategory.PLUMBING,
      ...overrides,
    });

    it('takes the creator from the token and applies the defaults', async () => {
      prisma.user.findFirst.mockResolvedValue({ buildingId: BUILDING_ID });
      prisma.building.findUnique.mockResolvedValue({ id: BUILDING_ID });
      prisma.maintenanceRequest.create.mockResolvedValue(buildRequest());

      await service.create(buildCreateDto(), requester);

      expect(prisma.maintenanceRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            createdById: REQUESTER_ID,
            buildingId: BUILDING_ID,
            status: MaintenanceStatus.OPEN,
            priority: MaintenancePriority.MEDIUM,
          }),
        }),
      );
      // No client buildingId: the actor's own building is used as-is.
    });

    it('keeps an explicit priority', async () => {
      prisma.user.findFirst.mockResolvedValue({ buildingId: BUILDING_ID });
      prisma.building.findUnique.mockResolvedValue({ id: BUILDING_ID });
      prisma.maintenanceRequest.create.mockResolvedValue(
        buildRequest({ priority: MaintenancePriority.HIGH }),
      );

      await service.create(
        buildCreateDto({ priority: MaintenancePriority.HIGH }),
        requester,
      );

      expect(prisma.maintenanceRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ priority: MaintenancePriority.HIGH }),
        }),
      );
    });

    it('rejects a technician', async () => {
      await expect(service.create(buildCreateDto(), technician)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.maintenanceRequest.create).not.toHaveBeenCalled();
    });

    it('ignores a building id sent by a requester and uses their own building', async () => {
      prisma.user.findFirst.mockResolvedValue({ buildingId: BUILDING_ID });
      prisma.building.findUnique.mockResolvedValue({ id: BUILDING_ID });
      prisma.maintenanceRequest.create.mockResolvedValue(buildRequest());

      await service.create(
        buildCreateDto({ buildingId: OTHER_BUILDING_ID }),
        requester,
      );

      expect(prisma.maintenanceRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ buildingId: BUILDING_ID }),
        }),
      );
    });

    it('refuses a requester with no building', async () => {
      prisma.user.findFirst.mockResolvedValue({ buildingId: null });

      await expect(service.create(buildCreateDto(), requester)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.maintenanceRequest.create).not.toHaveBeenCalled();
    });

    it('refuses an administrator: reporting a problem is not an administrative action', async () => {
      await expect(service.create(buildCreateDto(), admin)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.maintenanceRequest.create).not.toHaveBeenCalled();
    });

    it('rejects an unknown building', async () => {
      prisma.building.findUnique.mockResolvedValue(null);

      await expect(
        service.create(buildCreateDto({ buildingId: BUILDING_ID }), requester),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('requires a building when the account has none and none is supplied', async () => {
      const buildinglessRequester = buildActor({
        id: OTHER_REQUESTER_ID,
        role: UserRole.REQUESTER,
        buildingId: null,
      });

      await expect(
        service.create(buildCreateDto(), buildinglessRequester),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('validation', () => {
    it('rejects invalid request data', async () => {
      const errors = await validate(
        plainToInstance(CreateMaintenanceRequestDto, {
          title: 'ab',
          description: 'short',
          category: 'NOPE',
          status: 'RESOLVED',
        }),
        { whitelist: true, forbidNonWhitelisted: true },
      );

      expect(errors.map((error) => error.property).sort()).toEqual([
        'category',
        'description',
        'status',
        'title',
      ]);
    });
  });

  describe('findAll', () => {
    it('scopes a requester to the requests they created', async () => {
      prisma.maintenanceRequest.count.mockResolvedValue(1);
      prisma.maintenanceRequest.findMany.mockResolvedValue([buildRequest()]);

      const page = await service.findAll(
        new QueryMaintenanceRequestsDto(),
        requester,
      );

      const args = prisma.maintenanceRequest.findMany.mock.calls[0]?.[0];
      expect(args?.where.AND).toContainEqual({ createdById: REQUESTER_ID });
      expect(args?.skip).toBe(0);
      expect(args?.take).toBe(20);
      expect(page.meta).toEqual({
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1,
      });
    });

    it('scopes a facility manager to their building', async () => {
      prisma.maintenanceRequest.count.mockResolvedValue(0);
      prisma.maintenanceRequest.findMany.mockResolvedValue([]);

      await service.findAll(new QueryMaintenanceRequestsDto(), manager);

      expect(prisma.maintenanceRequest.findMany.mock.calls[0]?.[0].where.AND)
        .toContainEqual({ buildingId: { in: [BUILDING_ID] } });
    });

    it('scopes a facility manager to every building they manage', async () => {
      prisma.maintenanceRequest.count.mockResolvedValue(0);
      prisma.maintenanceRequest.findMany.mockResolvedValue([]);

      await service.findAll(
        new QueryMaintenanceRequestsDto(),
        buildActor({
          id: MANAGER_ID,
          role: UserRole.FACILITY_MANAGER,
          managedBuildingIds: [BUILDING_ID, OTHER_BUILDING_ID],
        }),
      );

      expect(prisma.maintenanceRequest.findMany.mock.calls[0]?.[0].where.AND)
        .toContainEqual({
          buildingId: { in: [BUILDING_ID, OTHER_BUILDING_ID] },
        });
    });

    it('scopes a technician to the requests assigned to them', async () => {
      prisma.maintenanceRequest.count.mockResolvedValue(0);
      prisma.maintenanceRequest.findMany.mockResolvedValue([]);

      await service.findAll(new QueryMaintenanceRequestsDto(), technician);

      expect(prisma.maintenanceRequest.findMany.mock.calls[0]?.[0].where.AND)
        .toContainEqual({ assignedTechnicianId: TECHNICIAN_ID });
    });

    it('applies filters, sorting and pagination', async () => {
      prisma.maintenanceRequest.count.mockResolvedValue(12);
      prisma.maintenanceRequest.findMany.mockResolvedValue([]);

      const query = Object.assign(new QueryMaintenanceRequestsDto(), {
        page: 3,
        limit: 5,
        status: MaintenanceStatus.RESOLVED,
        priority: MaintenancePriority.HIGH,
        category: MaintenanceCategory.HVAC,
        createdFrom: '2026-01-01T00:00:00.000Z',
        createdTo: '2026-02-01T00:00:00.000Z',
        sortBy: 'priority' as const,
        sortOrder: 'asc' as const,
      });

      const page = await service.findAll(query, requester);

      const args = prisma.maintenanceRequest.findMany.mock.calls[0]?.[0];
      expect(args?.skip).toBe(10);
      expect(args?.take).toBe(5);
      expect(args?.orderBy).toEqual({ priority: 'asc' });
      expect(args?.where.AND).toContainEqual({ status: MaintenanceStatus.RESOLVED });
      expect(args?.where.AND).toContainEqual({ priority: MaintenancePriority.HIGH });
      expect(args?.where.AND).toContainEqual({ category: MaintenanceCategory.HVAC });
      expect(args?.where.AND).toContainEqual({
        createdAt: {
          gte: new Date('2026-01-01T00:00:00.000Z'),
          lte: new Date('2026-02-01T00:00:00.000Z'),
        },
      });
      expect(page.meta.totalPages).toBe(3);
    });

    it('refuses a building filter outside the manager scope', async () => {
      await expect(
        service.findAll(
          Object.assign(new QueryMaintenanceRequestsDto(), {
            buildingId: OTHER_BUILDING_ID,
          }),
          manager,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lets an administrator filter by any building', async () => {
      prisma.maintenanceRequest.count.mockResolvedValue(0);
      prisma.maintenanceRequest.findMany.mockResolvedValue([]);

      await service.findAll(
        Object.assign(new QueryMaintenanceRequestsDto(), {
          buildingId: OTHER_BUILDING_ID,
        }),
        admin,
      );

      expect(prisma.maintenanceRequest.findMany.mock.calls[0]?.[0].where.AND)
        .toContainEqual({ buildingId: OTHER_BUILDING_ID });
    });
  });

  describe('findOne', () => {
    it('returns a request to its creator', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildRequest());

      await expect(service.findOne(REQUEST_ID, requester)).resolves.toMatchObject(
        { id: REQUEST_ID },
      );
    });

    it('throws NotFound for an unknown id', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(null);

      await expect(service.findOne(REQUEST_ID, requester)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('hides another requester’s request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildRequest());

      await expect(
        service.findOne(REQUEST_ID, otherRequester),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses a manager from another building', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildRequest());

      await expect(service.findOne(REQUEST_ID, otherManager)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('shows a technician only the requests assigned to them', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildRequest());

      await expect(service.findOne(REQUEST_ID, technician)).rejects.toBeInstanceOf(
        ForbiddenException,
      );

      prisma.maintenanceRequest.findUnique.mockResolvedValue(
        buildRequest({ assignedTechnicianId: TECHNICIAN_ID }),
      );

      await expect(service.findOne(REQUEST_ID, technician)).resolves.toMatchObject({
        id: REQUEST_ID,
      });
    });
  });

  describe('update', () => {
    it('lets a requester edit their own open request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.maintenanceRequest.update.mockResolvedValue(
        buildRequest({ title: 'Leaking pipe, worse now' }),
      );

      await service.update(
        REQUEST_ID,
        { title: 'Leaking pipe, worse now' },
        requester,
      );

      expect(prisma.maintenanceRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: REQUEST_ID },
          data: { title: 'Leaking pipe, worse now' },
        }),
      );
    });

    it('refuses once the work has started', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(
        buildAccessRow({ status: MaintenanceStatus.IN_PROGRESS }),
      );

      await expect(
        service.update(REQUEST_ID, { title: 'Another title' }, requester),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses once an assigned technician has actually started the job', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.workOrder.findFirst.mockResolvedValue({
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      });

      await expect(
        service.update(REQUEST_ID, { title: 'Another title' }, requester),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.maintenanceRequest.update).not.toHaveBeenCalled();
    });

    it('refuses another requester', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.update(REQUEST_ID, { title: 'Another title' }, otherRequester),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects an empty patch', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(service.update(REQUEST_ID, {}, requester)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('lets a manager edit a request in their building', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(
        buildAccessRow({ status: MaintenanceStatus.IN_PROGRESS }),
      );
      prisma.maintenanceRequest.update.mockResolvedValue(buildRequest());

      await expect(
        service.update(
          REQUEST_ID,
          { priority: MaintenancePriority.CRITICAL },
          manager,
        ),
      ).resolves.toMatchObject({ id: REQUEST_ID });
    });
  });

  describe('updateStatus', () => {
    it('refuses a requester', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.updateStatus(
          REQUEST_ID,
          { status: MaintenanceStatus.CLOSED },
          requester,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses a transition outside the lifecycle', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.updateStatus(
          REQUEST_ID,
          { status: MaintenanceStatus.RESOLVED },
          manager,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('lets the assigned technician resolve the request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(
        buildAccessRow({
          status: MaintenanceStatus.IN_PROGRESS,
          assignedTechnicianId: TECHNICIAN_ID,
        }),
      );
      prisma.maintenanceRequest.update.mockResolvedValue(
        buildRequest({ status: MaintenanceStatus.RESOLVED }),
      );

      await service.updateStatus(
        REQUEST_ID,
        { status: MaintenanceStatus.RESOLVED },
        technician,
      );

      expect(prisma.maintenanceRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: MaintenanceStatus.RESOLVED },
        }),
      );
    });

    it('stops a technician closing the request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(
        buildAccessRow({
          status: MaintenanceStatus.IN_PROGRESS,
          assignedTechnicianId: TECHNICIAN_ID,
        }),
      );

      await expect(
        service.updateStatus(
          REQUEST_ID,
          { status: MaintenanceStatus.CLOSED },
          technician,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses a technician who is not assigned', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.updateStatus(
          REQUEST_ID,
          { status: MaintenanceStatus.IN_PROGRESS },
          technician,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses to start work while no technician is assigned', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(
        buildAccessRow({ status: MaintenanceStatus.OPEN, assignedTechnicianId: null }),
      );

      await expect(
        service.updateStatus(
          REQUEST_ID,
          { status: MaintenanceStatus.IN_PROGRESS },
          manager,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.maintenanceRequest.update).not.toHaveBeenCalled();
    });

    it('refuses to pause a request while no technician is assigned', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(
        buildAccessRow({ status: MaintenanceStatus.OPEN, assignedTechnicianId: null }),
      );

      await expect(
        service.updateStatus(
          REQUEST_ID,
          { status: MaintenanceStatus.ON_HOLD },
          manager,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.maintenanceRequest.update).not.toHaveBeenCalled();
    });

    it('audits an approval when work starts on an open request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(
        buildAccessRow({
          status: MaintenanceStatus.OPEN,
          assignedTechnicianId: TECHNICIAN_ID,
        }),
      );
      prisma.maintenanceRequest.update.mockResolvedValue(
        buildRequest({ status: MaintenanceStatus.IN_PROGRESS }),
      );

      await service.updateStatus(
        REQUEST_ID,
        { status: MaintenanceStatus.IN_PROGRESS },
        manager,
      );

      expect(prisma.activityLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: ActivityAction.MAINTENANCE_REQUEST_APPROVED,
          actor: expect.objectContaining({ id: manager.id }),
          entityId: REQUEST_ID,
          previousValues: { status: MaintenanceStatus.OPEN },
          newValues: { status: MaintenanceStatus.IN_PROGRESS },
        }),
      });
    });

    it('audits a close without a technician as a rejection', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(
        buildAccessRow({ status: MaintenanceStatus.OPEN, assignedTechnicianId: null }),
      );
      prisma.maintenanceRequest.update.mockResolvedValue(
        buildRequest({ status: MaintenanceStatus.CLOSED }),
      );

      await service.updateStatus(
        REQUEST_ID,
        { status: MaintenanceStatus.CLOSED },
        manager,
      );

      expect(prisma.activityLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: ActivityAction.MAINTENANCE_REQUEST_REJECTED,
          previousValues: { status: MaintenanceStatus.OPEN },
          newValues: { status: MaintenanceStatus.CLOSED },
        }),
      });
    });
  });

  describe('assignTechnician', () => {
    it('assigns an active technician of the same building', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.user.findFirst.mockResolvedValue({
        id: TECHNICIAN_ID,
        buildingId: BUILDING_ID,
      });
      prisma.maintenanceRequest.update.mockResolvedValue(
        buildRequest({ assignedTechnicianId: TECHNICIAN_ID }),
      );

      await service.assignTechnician(REQUEST_ID, { technicianId: TECHNICIAN_ID }, manager);

      expect(prisma.maintenanceRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { assignedTechnician: { connect: { id: TECHNICIAN_ID } } },
        }),
      );
    });

    it('refuses a technician trying to assign work', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.assignTechnician(REQUEST_ID, { technicianId: TECHNICIAN_ID }, technician),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects an id that is not an active technician', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(
        service.assignTechnician(REQUEST_ID, { technicianId: TECHNICIAN_ID }, manager),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a technician from another building', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.user.findFirst.mockResolvedValue({
        id: TECHNICIAN_ID,
        buildingId: OTHER_BUILDING_ID,
      });

      await expect(
        service.assignTechnician(REQUEST_ID, { technicianId: TECHNICIAN_ID }, manager),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses to assign a closed request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(
        buildAccessRow({ status: MaintenanceStatus.CLOSED }),
      );

      await expect(
        service.assignTechnician(REQUEST_ID, { technicianId: TECHNICIAN_ID }, manager),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('addImages', () => {
    const pngFile = {
      originalname: 'leak.png',
      mimetype: 'image/png',
      size: PNG.length,
      buffer: PNG,
    };

    it('stores the binary and the metadata', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.maintenanceImage.createMany.mockResolvedValue({ count: 1 });
      prisma.maintenanceImage.findMany.mockResolvedValue([imageMeta]);

      const result = await service.addImages(REQUEST_ID, [pngFile], requester);

      expect(storage.save).toHaveBeenCalledWith({
        data: PNG,
        extension: 'png',
      });
      expect(prisma.maintenanceImage.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              requestId: REQUEST_ID,
              storageKey: '0f8fad5b-d9cb-469f-a165-70867728950e.png',
              originalFilename: 'leak.png',
              mimeType: 'image/png',
              fileSize: 12,
            }),
          ],
        }),
      );
      // The stored URL is an API path, never a filesystem path.
      const created = prisma.maintenanceImage.createMany.mock.calls[0]?.[0].data[0];
      expect(created.imageUrl).toMatch(
        new RegExp(`^/maintenance-requests/${REQUEST_ID}/images/[0-9a-f-]{36}/content$`),
      );
      expect(result).toEqual([imageMeta]);
    });

    it('rejects an upload with no files', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.addImages(REQUEST_ID, [], requester),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an unsupported MIME type', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.addImages(
          REQUEST_ID,
          [{ ...pngFile, mimetype: 'application/pdf' }],
          requester,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects content that does not match the declared type', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.addImages(
          REQUEST_ID,
          [{ ...pngFile, buffer: Buffer.from('<script>alert(1)</script>') }],
          requester,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a request the caller cannot access', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.addImages(REQUEST_ID, [pngFile], otherRequester),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(storage.save).not.toHaveBeenCalled();
    });

    it('removes stored files when the metadata write fails', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.maintenanceImage.createMany.mockRejectedValue(new Error('db down'));

      await expect(
        service.addImages(REQUEST_ID, [pngFile], requester),
      ).rejects.toThrow('db down');
      expect(storage.remove).toHaveBeenCalledWith(
        '0f8fad5b-d9cb-469f-a165-70867728950e.png',
      );
    });
  });

  describe('images', () => {
    it('lists the metadata of a viewable request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.maintenanceImage.findMany.mockResolvedValue([imageMeta]);

      await expect(service.listImages(REQUEST_ID, requester)).resolves.toEqual([
        imageMeta,
      ]);
    });

    it('streams an image to a caller who may view the request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.maintenanceImage.findFirst.mockResolvedValue({
        storageKey: '0f8fad5b-d9cb-469f-a165-70867728950e.png',
        mimeType: 'image/png',
        originalFilename: 'leak.png',
      });
      const stream = { readable: true };
      storage.open.mockResolvedValue({ stream, size: 12 });

      await expect(service.openImage(REQUEST_ID, IMAGE_ID, requester)).resolves.toEqual(
        { stream, size: 12, mimeType: 'image/png', filename: 'leak.png' },
      );
    });

    it('answers 404 when the binary is missing', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.maintenanceImage.findFirst.mockResolvedValue({
        storageKey: '0f8fad5b-d9cb-469f-a165-70867728950e.png',
        mimeType: 'image/png',
        originalFilename: 'leak.png',
      });
      storage.open.mockResolvedValue(null);

      await expect(
        service.openImage(REQUEST_ID, IMAGE_ID, requester),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses to stream images of a request the caller cannot access', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.openImage(REQUEST_ID, IMAGE_ID, otherRequester),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(storage.open).not.toHaveBeenCalled();
    });
  });

  describe('comments', () => {
    const COMMENT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const comment = {
      id: COMMENT_ID,
      requestId: REQUEST_ID,
      authorId: MANAGER_ID,
      body: 'The photo shows a swollen cabinet. Is the supply valve reachable?',
      createdAt: new Date('2026-01-03T08:00:00.000Z'),
      author: {
        id: MANAGER_ID,
        firstName: 'Maya',
        lastName: 'Mokoena',
        email: 'manager@fixtrack.test',
        role: UserRole.FACILITY_MANAGER,
      },
    };

    it('lets the facility manager answer the requester', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.maintenanceRequestComment.create.mockResolvedValue(comment);

      await expect(
        service.addComment(REQUEST_ID, { body: comment.body }, manager),
      ).resolves.toEqual(comment);

      expect(prisma.maintenanceRequestComment.create).toHaveBeenCalledWith({
        data: {
          requestId: REQUEST_ID,
          authorId: MANAGER_ID,
          body: comment.body,
        },
        select: expect.any(Object),
      });
    });

    it('lets the requester reply on their own request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.maintenanceRequestComment.create.mockResolvedValue({
        ...comment,
        authorId: REQUESTER_ID,
      });

      await expect(
        service.addComment(REQUEST_ID, { body: 'Yes, it is behind the panel.' }, requester),
      ).resolves.toMatchObject({ authorId: REQUESTER_ID });
    });

    it('refuses a requester who did not file the request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.addComment(REQUEST_ID, { body: 'Not my request.' }, otherRequester),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.maintenanceRequestComment.create).not.toHaveBeenCalled();
    });

    it('lists the thread oldest first for someone who may read the request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildAccessRow());
      prisma.maintenanceRequestComment.findMany.mockResolvedValue([comment]);

      await expect(service.listComments(REQUEST_ID, requester)).resolves.toEqual([
        comment,
      ]);
      expect(prisma.maintenanceRequestComment.findMany).toHaveBeenCalledWith({
        where: { requestId: REQUEST_ID },
        select: expect.any(Object),
        orderBy: { createdAt: 'asc' },
      });
    });
  });
});
