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
import { WorkOrderStatus } from '../common/enums/work-order-status.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { STORAGE_SERVICE } from '../common/storage/storage.interface.js';
import { DomainEventsService } from '../notifications/domain/domain-events.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CompleteWorkOrderDto } from './dto/complete-work-order.dto.js';
import { CreateWorkOrderDto } from './dto/create-work-order.dto.js';
import { QueryWorkOrdersDto } from './dto/query-work-orders.dto.js';
import { UpdateWorkOrderStatusDto } from './dto/update-work-order-status.dto.js';
import type {
  WorkOrderAccessRow,
  WorkOrderDetail,
} from './work-order-select.js';
import { WorkOrdersService } from './work-orders.service.js';

const BUILDING_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_BUILDING_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';
const REQUESTER_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_REQUESTER_ID = '55555555-5555-4555-8555-555555555555';
const MANAGER_ID = '66666666-6666-4666-8666-666666666666';
const TECHNICIAN_ID = '77777777-7777-4777-8777-777777777777';
const SECOND_TECHNICIAN_ID = '88888888-8888-4888-8888-888888888888';
const ADMIN_ID = '99999999-9999-4999-8999-999999999999';
const WORK_ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const DAY_MS = 24 * 60 * 60 * 1000;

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

const manager = buildActor({
  id: MANAGER_ID,
  role: UserRole.FACILITY_MANAGER,
  managedBuildingIds: [BUILDING_ID],
});
const otherManager = buildActor({
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  role: UserRole.FACILITY_MANAGER,
  buildingId: OTHER_BUILDING_ID,
  managedBuildingIds: [OTHER_BUILDING_ID],
});
const technician = buildActor({
  id: TECHNICIAN_ID,
  role: UserRole.TECHNICIAN,
});
const otherTechnician = buildActor({
  id: SECOND_TECHNICIAN_ID,
  role: UserRole.TECHNICIAN,
});
const requester = buildActor({
  id: REQUESTER_ID,
  role: UserRole.REQUESTER,
});
const otherRequester = buildActor({
  id: OTHER_REQUESTER_ID,
  role: UserRole.REQUESTER,
});
const admin = buildActor({
  id: ADMIN_ID,
  role: UserRole.ADMIN,
  buildingId: null,
});

const maintenanceRequest = {
  id: REQUEST_ID,
  title: 'Leaking pipe in the bathroom',
  buildingId: BUILDING_ID,
  status: MaintenanceStatus.OPEN,
  priority: MaintenancePriority.MEDIUM,
};

function buildDetail(
  overrides: Partial<WorkOrderDetail> = {},
): WorkOrderDetail {
  return {
    id: WORK_ORDER_ID,
    maintenanceRequestId: REQUEST_ID,
    buildingId: BUILDING_ID,
    technicianId: TECHNICIAN_ID,
    assignedById: MANAGER_ID,
    title: 'Replace the failed bathroom mixer tap',
    description: 'Shut off the riser and replace the mixer body.',
    instructions: 'Isolate the water first.',
    priority: MaintenancePriority.HIGH,
    status: WorkOrderStatus.ASSIGNED,
    scheduledStartDate: new Date('2026-12-01T08:00:00.000Z'),
    deadline: new Date('2026-12-03T17:00:00.000Z'),
    acceptedAt: null,
    startedAt: null,
    completedAt: null,
    completionNotes: null,
    holdReason: null,
    heldById: null,
    heldAt: null,
    resumeStatus: null,
    reviewNotes: null,
    reviewedAt: null,
    cancellationReason: null,
    createdAt: new Date('2026-11-28T08:00:00.000Z'),
    updatedAt: new Date('2026-11-28T08:00:00.000Z'),
    technician: {
      id: TECHNICIAN_ID,
      firstName: 'Thabo',
      lastName: 'Dlamini',
      email: 'tech@fixtrack.test',
      role: UserRole.TECHNICIAN,
    },
    assignedBy: {
      id: MANAGER_ID,
      firstName: 'Maya',
      lastName: 'Mokoena',
      email: 'manager@fixtrack.test',
      role: UserRole.FACILITY_MANAGER,
    },
    building: { id: BUILDING_ID, name: 'Maple Tower', code: 'MPL' },
    maintenanceRequest: {
      id: REQUEST_ID,
      title: 'Leaking pipe in the bathroom',
      status: MaintenanceStatus.OPEN,
      category: MaintenanceCategory.PLUMBING,
    },
    images: [],
    submissions: [],
    heldBy: null,
    ...overrides,
  };
}

/** The small projection used for authorization decisions. */
function buildAccessRow(
  overrides: Partial<WorkOrderAccessRow> = {},
): WorkOrderAccessRow {
  return {
    id: WORK_ORDER_ID,
    maintenanceRequestId: REQUEST_ID,
    buildingId: BUILDING_ID,
    technicianId: TECHNICIAN_ID,
    status: WorkOrderStatus.ASSIGNED,
    startedAt: null,
    resumeStatus: null,
    scheduledStartDate: new Date('2026-12-01T08:00:00.000Z'),
    deadline: new Date('2026-12-03T17:00:00.000Z'),
    maintenanceRequest: { createdById: REQUESTER_ID },
    ...overrides,
  };
}

type TransactionMock = {
  $queryRaw: ReturnType<typeof vi.fn>;
  workOrder: {
    findFirst: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  maintenanceRequest: {
    findUnique: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  activityLog: { create: ReturnType<typeof vi.fn> };
  outboxEvent: { create: ReturnType<typeof vi.fn> };
};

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
  // Interactive transactions receive the same functions as the root client, so
  // a mock set on one is visible through both — exactly like Prisma, where a
  // transaction client proxies the same tables.
  const workOrderUpdate = vi.fn();
  const activityLogCreate = vi.fn().mockResolvedValue({ id: 'log-1' });

  const tx: TransactionMock = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    workOrder: { findFirst: vi.fn(), create: vi.fn(), update: workOrderUpdate },
    maintenanceRequest: { findUnique: vi.fn(), update: vi.fn() },
    activityLog: { create: activityLogCreate },
    outboxEvent: { create: vi.fn().mockResolvedValue({ id: 'outbox-1' }) },
  };

  return {
    workOrder: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: workOrderUpdate,
      groupBy: vi.fn(),
    },
    maintenanceRequest: { findUnique: vi.fn(), update: tx.maintenanceRequest.update },
    workOrderImage: {
      createMany: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    user: { findFirst: vi.fn(), findMany: vi.fn() },
    activityLog: { create: activityLogCreate },
    outboxEvent: { create: vi.fn().mockResolvedValue({ id: 'outbox-1' }) },
    // The service uses both transaction shapes: interactive for creation (the
    // row lock needs it) and batched for a write plus its outbox event.
    $transaction: vi.fn((input: unknown) =>
      Array.isArray(input)
        ? Promise.all(input)
        : (input as (client: TransactionMock) => unknown)(tx),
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

function buildCreateDto(
  overrides: Partial<CreateWorkOrderDto> = {},
): CreateWorkOrderDto {
  return {
    maintenanceRequestId: REQUEST_ID,
    description: 'Shut off the riser and replace the mixer body.',
    instructions: 'Isolate the water first.',
    ...overrides,
  };
}

describe('WorkOrdersService', () => {
  let service: WorkOrdersService;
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
        WorkOrdersService,
        { provide: PrismaService, useValue: prisma },
        { provide: DomainEventsService, useValue: createEventsMock() },
        { provide: AuditLogService, useValue: createAuditMock() },
        { provide: STORAGE_SERVICE, useValue: storage },
      ],
    }).compile();

    service = module.get(WorkOrdersService);
  });

  describe('create', () => {
    it('creates a PENDING job from the request, inheriting the building and priority', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);
      prisma.tx.workOrder.create.mockResolvedValue(
        buildDetail({
          status: WorkOrderStatus.PENDING,
          technicianId: null,
          technician: null,
          priority: MaintenancePriority.MEDIUM,
          title: maintenanceRequest.title,
        }),
      );

      const result = await service.create(buildCreateDto(), manager);

      expect(prisma.tx.workOrder.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            maintenanceRequestId: REQUEST_ID,
            buildingId: BUILDING_ID,
            assignedById: MANAGER_ID,
            technicianId: null,
            status: WorkOrderStatus.PENDING,
            title: maintenanceRequest.title,
            priority: MaintenancePriority.MEDIUM,
          }),
        }),
      );
      expect(result.technicianId).toBeNull();
    });

    it('starts ASSIGNED when a technician is supplied', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);
      prisma.user.findFirst.mockResolvedValue({
        id: TECHNICIAN_ID,
        buildingId: BUILDING_ID,
      });
      prisma.tx.workOrder.create.mockResolvedValue(buildDetail());

      await service.create(
        buildCreateDto({ technicianId: TECHNICIAN_ID }),
        manager,
      );

      expect(prisma.tx.workOrder.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            technicianId: TECHNICIAN_ID,
            status: WorkOrderStatus.ASSIGNED,
          }),
        }),
      );
    });

    it('mirrors the technician onto the request, keeping both records', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);
      prisma.user.findFirst.mockResolvedValue({
        id: TECHNICIAN_ID,
        buildingId: BUILDING_ID,
      });
      prisma.tx.workOrder.create.mockResolvedValue(buildDetail());
      prisma.tx.maintenanceRequest.findUnique.mockResolvedValue({
        id: REQUEST_ID,
        title: maintenanceRequest.title,
        status: MaintenanceStatus.OPEN,
        buildingId: BUILDING_ID,
        assignedTechnicianId: null,
      });

      await service.create(
        buildCreateDto({ technicianId: TECHNICIAN_ID }),
        manager,
      );

      expect(prisma.tx.maintenanceRequest.update).toHaveBeenCalledWith({
        where: { id: REQUEST_ID },
        data: { assignedTechnicianId: TECHNICIAN_ID },
      });
    });

    it('serialises creation by locking the request row', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);
      prisma.tx.workOrder.create.mockResolvedValue(buildDetail());

      await service.create(buildCreateDto(), manager);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.tx.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('refuses a request that already has an active work order', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);
      prisma.tx.workOrder.findFirst.mockResolvedValue({ id: WORK_ORDER_ID });

      await expect(service.create(buildCreateDto(), manager)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.tx.workOrder.create).not.toHaveBeenCalled();
    });

    it('allows a replacement once the previous work order was cancelled', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);
      prisma.tx.workOrder.findFirst.mockResolvedValue(null);
      prisma.tx.workOrder.create.mockResolvedValue(buildDetail());

      await expect(service.create(buildCreateDto(), manager)).resolves.toBeDefined();
      expect(prisma.tx.workOrder.create).toHaveBeenCalled();
    });

    it('refuses a closed maintenance request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue({
        ...maintenanceRequest,
        status: MaintenanceStatus.CLOSED,
      });

      await expect(service.create(buildCreateDto(), manager)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('answers 404 for an unknown request', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(null);

      await expect(service.create(buildCreateDto(), manager)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('refuses a requester and a technician', async () => {
      await expect(service.create(buildCreateDto(), requester)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(service.create(buildCreateDto(), technician)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.maintenanceRequest.findUnique).not.toHaveBeenCalled();
    });

    it('refuses a manager who does not manage the request building', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);

      await expect(service.create(buildCreateDto(), otherManager)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('lets an administrator create across buildings', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);
      prisma.tx.workOrder.create.mockResolvedValue(buildDetail());

      await expect(service.create(buildCreateDto(), admin)).resolves.toBeDefined();
    });

    it('rejects a technician from another building', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);
      prisma.user.findFirst.mockResolvedValue({
        id: TECHNICIAN_ID,
        buildingId: OTHER_BUILDING_ID,
      });

      await expect(
        service.create(buildCreateDto({ technicianId: TECHNICIAN_ID }), manager),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an id that is not an active technician', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(
        service.create(buildCreateDto({ technicianId: TECHNICIAN_ID }), manager),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a deadline that is not after the scheduled start', async () => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(maintenanceRequest);

      await expect(
        service.create(
          buildCreateDto({
            scheduledStartDate: '2026-12-03T09:00:00.000Z',
            deadline: '2026-12-03T08:00:00.000Z',
          }),
          manager,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('validation', () => {
    it('rejects an incomplete create payload', async () => {
      const errors = await validate(
        plainToInstance(CreateWorkOrderDto, {
          maintenanceRequestId: 'not-a-uuid',
          title: 'ab',
          description: 'short',
          instructions: null,
          deadline: 'tomorrow',
          status: 'COMPLETED',
        }),
        { whitelist: true, forbidNonWhitelisted: true },
      );

      expect(errors.map((error) => error.property).sort()).toEqual([
        'deadline',
        'description',
        'instructions',
        'maintenanceRequestId',
        'status',
        'title',
      ]);
    });

    it('rejects completion without notes', async () => {
      const errors = await validate(
        plainToInstance(CompleteWorkOrderDto, { completionNotes: 'done' }),
      );

      expect(errors.map((error) => error.property)).toEqual(['completionNotes']);
    });

    it('rejects COMPLETED through the status endpoint', async () => {
      const errors = await validate(
        plainToInstance(UpdateWorkOrderStatusDto, {
          status: WorkOrderStatus.COMPLETED,
        }),
      );

      expect(errors.map((error) => error.property)).toEqual(['status']);
    });
  });

  describe('assignment', () => {
    it('assigns an active technician of the building', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.PENDING, technicianId: null }),
      );
      prisma.user.findFirst.mockResolvedValue({
        id: SECOND_TECHNICIAN_ID,
        buildingId: BUILDING_ID,
      });
      prisma.workOrder.update.mockResolvedValue(
        buildDetail({ technicianId: SECOND_TECHNICIAN_ID }),
      );

      await service.assign(
        WORK_ORDER_ID,
        { technicianId: SECOND_TECHNICIAN_ID },
        manager,
      );

      expect(prisma.workOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            technicianId: SECOND_TECHNICIAN_ID,
            status: WorkOrderStatus.ASSIGNED,
          }),
        }),
      );
    });

    it('is a no-op when the same technician is selected', async () => {
      prisma.workOrder.findUnique
        .mockResolvedValueOnce(buildAccessRow())
        .mockResolvedValueOnce(buildDetail());

      await service.assign(
        WORK_ORDER_ID,
        { technicianId: TECHNICIAN_ID },
        manager,
      );

      expect(prisma.workOrder.update).not.toHaveBeenCalled();
    });

    it('refuses to assign a technician who is not active in the building', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.PENDING, technicianId: null }),
      );
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(
        service.assign(
          WORK_ORDER_ID,
          { technicianId: SECOND_TECHNICIAN_ID },
          manager,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a technician trying to assign work', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.assign(
          WORK_ORDER_ID,
          { technicianId: SECOND_TECHNICIAN_ID },
          technician,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses to assign once the job was accepted', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.IN_PROGRESS }),
      );

      await expect(
        service.assign(
          WORK_ORDER_ID,
          { technicianId: SECOND_TECHNICIAN_ID },
          manager,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('reassigns and resets the lifecycle', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({
          status: WorkOrderStatus.IN_PROGRESS,
          startedAt: new Date('2026-11-28T09:00:00.000Z'),
        }),
      );
      prisma.user.findFirst.mockResolvedValue({
        id: SECOND_TECHNICIAN_ID,
        buildingId: BUILDING_ID,
      });
      prisma.workOrder.update.mockResolvedValue(
        buildDetail({ technicianId: SECOND_TECHNICIAN_ID }),
      );

      await service.reassign(
        WORK_ORDER_ID,
        { technicianId: SECOND_TECHNICIAN_ID },
        manager,
      );

      expect(prisma.workOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            technicianId: SECOND_TECHNICIAN_ID,
            status: WorkOrderStatus.ASSIGNED,
            acceptedAt: null,
            startedAt: null,
            completedAt: null,
            completionNotes: null,
            holdReason: null,
          }),
        }),
      );
    });

    it('refuses to reassign a job that has no technician yet', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.PENDING, technicianId: null }),
      );

      await expect(
        service.reassign(
          WORK_ORDER_ID,
          { technicianId: SECOND_TECHNICIAN_ID },
          manager,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses to reassign a completed job', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.COMPLETED }),
      );

      await expect(
        service.reassign(
          WORK_ORDER_ID,
          { technicianId: SECOND_TECHNICIAN_ID },
          manager,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('answers 404 for an unknown work order', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(null);

      await expect(
        service.assign(
          WORK_ORDER_ID,
          { technicianId: SECOND_TECHNICIAN_ID },
          manager,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('status lifecycle', () => {
    it('accepts an assignment', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(buildAccessRow());
      prisma.workOrder.update.mockResolvedValue(
        buildDetail({ status: WorkOrderStatus.IN_PROGRESS }),
      );

      await service.updateStatus(
        WORK_ORDER_ID,
        { status: WorkOrderStatus.IN_PROGRESS },
        technician,
      );

      expect(prisma.workOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: WorkOrderStatus.IN_PROGRESS,
            acceptedAt: expect.any(Date),
          }),
        }),
      );
    });

    it('starts work and records the start time', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.ASSIGNED }),
      );
      prisma.workOrder.update.mockResolvedValue(
        buildDetail({ status: WorkOrderStatus.IN_PROGRESS }),
      );

      await service.updateStatus(
        WORK_ORDER_ID,
        { status: WorkOrderStatus.IN_PROGRESS },
        technician,
      );

      expect(prisma.workOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: WorkOrderStatus.IN_PROGRESS,
            startedAt: expect.any(Date),
          }),
        }),
      );
    });

    it('mirrors the start onto the request without changing the work order record', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.ASSIGNED }),
      );
      prisma.workOrder.update.mockResolvedValue(
        buildDetail({ status: WorkOrderStatus.IN_PROGRESS }),
      );
      prisma.tx.maintenanceRequest.findUnique.mockResolvedValue({
        id: REQUEST_ID,
        title: 'Leaking pipe in the bathroom',
        status: MaintenanceStatus.OPEN,
        buildingId: BUILDING_ID,
        assignedTechnicianId: TECHNICIAN_ID,
      });

      await service.updateStatus(
        WORK_ORDER_ID,
        { status: WorkOrderStatus.IN_PROGRESS },
        technician,
      );

      expect(prisma.tx.maintenanceRequest.update).toHaveBeenCalledWith({
        where: { id: REQUEST_ID },
        data: { status: MaintenanceStatus.IN_PROGRESS },
      });
      expect(prisma.tx.activityLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: ActivityAction.MAINTENANCE_REQUEST_STATUS_CHANGED,
          entityId: REQUEST_ID,
          previousValues: { status: MaintenanceStatus.OPEN },
          newValues: { status: MaintenanceStatus.IN_PROGRESS },
        }),
      });
    });

    it('audits the lifecycle transition with its previous status', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.ASSIGNED }),
      );
      prisma.workOrder.update.mockResolvedValue(
        buildDetail({ status: WorkOrderStatus.IN_PROGRESS }),
      );

      await service.updateStatus(
        WORK_ORDER_ID,
        { status: WorkOrderStatus.IN_PROGRESS },
        technician,
      );

      expect(prisma.tx.activityLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: ActivityAction.WORK_ORDER_ACCEPTED,
          actor: expect.objectContaining({ id: technician.id }),
          entityId: WORK_ORDER_ID,
          previousValues: { status: WorkOrderStatus.ASSIGNED },
          newValues: { status: WorkOrderStatus.IN_PROGRESS },
        }),
      });
    });

    it('requires a reason to put a job on hold', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.IN_PROGRESS }),
      );

      await expect(
        service.updateStatus(
          WORK_ORDER_ID,
          { status: WorkOrderStatus.ON_HOLD },
          manager,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.workOrder.update).not.toHaveBeenCalled();
    });

    it('stores the blocked reason and resumes with the original start', async () => {
      const startedAt = new Date('2026-11-28T09:00:00.000Z');
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.IN_PROGRESS, startedAt }),
      );
      prisma.workOrder.update.mockResolvedValue(
        buildDetail({ status: WorkOrderStatus.ON_HOLD }),
      );

      await service.updateStatus(
        WORK_ORDER_ID,
        {
          status: WorkOrderStatus.ON_HOLD,
          reason: 'Waiting for the replacement part',
        },
        manager,
      );

      expect(prisma.workOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: WorkOrderStatus.ON_HOLD,
            holdReason: 'Waiting for the replacement part',
            heldById: manager.id,
            resumeStatus: WorkOrderStatus.IN_PROGRESS,
          }),
        }),
      );

      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({
          status: WorkOrderStatus.ON_HOLD,
          startedAt,
          resumeStatus: WorkOrderStatus.IN_PROGRESS,
        }),
      );

      await service.updateStatus(
        WORK_ORDER_ID,
        { status: WorkOrderStatus.IN_PROGRESS },
        manager,
      );

      expect(prisma.workOrder.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: WorkOrderStatus.IN_PROGRESS,
            holdReason: null,
            resumeStatus: null,
          }),
        }),
      );
    });

    it('rejects a transition outside the lifecycle', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.PENDING }),
      );

      await expect(
        service.updateStatus(
          WORK_ORDER_ID,
          { status: WorkOrderStatus.IN_PROGRESS },
          technician,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('cannot accept a job that was never assigned', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.PENDING, technicianId: null }),
      );

      await expect(
        service.updateStatus(
          WORK_ORDER_ID,
          { status: WorkOrderStatus.IN_PROGRESS },
          manager,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses a technician who is not the assignee', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.updateStatus(
          WORK_ORDER_ID,
          { status: WorkOrderStatus.IN_PROGRESS },
          otherTechnician,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('treats the same status as a no-op', async () => {
      prisma.workOrder.findUnique
        .mockResolvedValueOnce(buildAccessRow())
        .mockResolvedValueOnce(buildDetail());

      await service.updateStatus(
        WORK_ORDER_ID,
        { status: WorkOrderStatus.ASSIGNED } as unknown as UpdateWorkOrderStatusDto,
        manager,
      );

      expect(prisma.workOrder.update).not.toHaveBeenCalled();
    });
  });

  describe('cancellation', () => {
    it('cancels with a reason', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.IN_PROGRESS }),
      );
      prisma.workOrder.update.mockResolvedValue(
        buildDetail({ status: WorkOrderStatus.CANCELLED }),
      );

      await service.cancel(
        WORK_ORDER_ID,
        { reason: 'The requester withdrew the report.' },
        manager,
      );

      expect(prisma.workOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            status: WorkOrderStatus.CANCELLED,
            cancellationReason: 'The requester withdrew the report.',
          },
        }),
      );
    });

    it('refuses a technician', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.cancel(
          WORK_ORDER_ID,
          { reason: 'Technicians cannot cancel work.' },
          technician,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses a terminal work order', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(
        buildAccessRow({ status: WorkOrderStatus.COMPLETED }),
      );

      await expect(
        service.cancel(
          WORK_ORDER_ID,
          { reason: 'Too late to cancel this job.' },
          manager,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('findOne', () => {
    it('shows the job to the assigned technician', async () => {
      prisma.workOrder.findUnique
        .mockResolvedValueOnce(buildAccessRow())
        .mockResolvedValueOnce(buildDetail());

      await expect(service.findOne(WORK_ORDER_ID, technician)).resolves.toMatchObject(
        { id: WORK_ORDER_ID },
      );
    });

    it('hides another technician’s job', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.findOne(WORK_ORDER_ID, otherTechnician),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('shows a requester the work for their own request only', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.findOne(WORK_ORDER_ID, otherRequester),
      ).rejects.toBeInstanceOf(ForbiddenException);

      prisma.workOrder.findUnique
        .mockResolvedValueOnce(buildAccessRow())
        .mockResolvedValueOnce(buildDetail());

      await expect(service.findOne(WORK_ORDER_ID, requester)).resolves.toBeDefined();
    });

    it('hides a job from a manager of another building', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.findOne(WORK_ORDER_ID, otherManager),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('answers 404 for an unknown id', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(null);

      await expect(service.findOne(WORK_ORDER_ID, manager)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('findAll', () => {
    it('scopes a technician to their own jobs', async () => {
      prisma.workOrder.count.mockResolvedValue(1);
      prisma.workOrder.findMany.mockResolvedValue([buildDetail()]);

      await service.findAll(new QueryWorkOrdersDto(), technician);

      const args = prisma.workOrder.findMany.mock.calls[0]?.[0];
      expect(args?.where.AND).toContainEqual({ technicianId: TECHNICIAN_ID });
    });

    it('scopes a manager to their buildings', async () => {
      prisma.workOrder.count.mockResolvedValue(0);
      prisma.workOrder.findMany.mockResolvedValue([]);

      await service.findAll(new QueryWorkOrdersDto(), manager);

      expect(prisma.workOrder.findMany.mock.calls[0]?.[0].where.AND).toContainEqual(
        { buildingId: { in: [BUILDING_ID] } },
      );
    });

    it('scopes a requester to their own requests', async () => {
      prisma.workOrder.count.mockResolvedValue(0);
      prisma.workOrder.findMany.mockResolvedValue([]);

      await service.findAll(new QueryWorkOrdersDto(), requester);

      expect(prisma.workOrder.findMany.mock.calls[0]?.[0].where.AND).toContainEqual(
        { maintenanceRequest: { createdById: REQUESTER_ID } },
      );
    });

    it('refuses a building filter outside the manager scope', async () => {
      await expect(
        service.findAll(
          Object.assign(new QueryWorkOrdersDto(), {
            buildingId: OTHER_BUILDING_ID,
          }),
          manager,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('applies filters, sorting and pagination', async () => {
      prisma.workOrder.count.mockResolvedValue(12);
      prisma.workOrder.findMany.mockResolvedValue([]);

      const query = Object.assign(new QueryWorkOrdersDto(), {
        page: 3,
        limit: 5,
        status: WorkOrderStatus.IN_PROGRESS,
        priority: MaintenancePriority.HIGH,
        maintenanceRequestId: REQUEST_ID,
        sortBy: 'deadline' as const,
        sortOrder: 'asc' as const,
      });

      const page = await service.findAll(query, manager);

      const args = prisma.workOrder.findMany.mock.calls[0]?.[0];
      expect(args?.skip).toBe(10);
      expect(args?.take).toBe(5);
      expect(args?.orderBy).toEqual({ deadline: 'asc' });
      expect(args?.where.AND).toContainEqual({
        status: WorkOrderStatus.IN_PROGRESS,
      });
      expect(args?.where.AND).toContainEqual({
        priority: MaintenancePriority.HIGH,
      });
      expect(args?.where.AND).toContainEqual({
        maintenanceRequestId: REQUEST_ID,
      });
      expect(page.meta.totalPages).toBe(3);
    });

    it('builds the overdue deadline bucket', async () => {
      prisma.workOrder.count.mockResolvedValue(0);
      prisma.workOrder.findMany.mockResolvedValue([]);

      await service.findAll(
        Object.assign(new QueryWorkOrdersDto(), { dueWindow: 'overdue' as const }),
        manager,
      );

      const conditions = prisma.workOrder.findMany.mock.calls[0]?.[0].where.AND;
      expect(conditions).toContainEqual({ deadline: { lt: expect.any(Date) } });
      expect(conditions).toContainEqual({
        status: {
          in: [
            WorkOrderStatus.PENDING,
            WorkOrderStatus.ASSIGNED,
            WorkOrderStatus.IN_PROGRESS,
            WorkOrderStatus.ON_HOLD,
            WorkOrderStatus.WAITING_FOR_REVIEW,
          ],
        },
      });
    });

    it('builds the due-today and upcoming buckets with day bounds', async () => {
      prisma.workOrder.count.mockResolvedValue(0);
      prisma.workOrder.findMany.mockResolvedValue([]);

      await service.findAll(
        Object.assign(new QueryWorkOrdersDto(), { dueWindow: 'today' as const }),
        manager,
      );

      const todayFilter = prisma.workOrder.findMany.mock.calls[0]?.[0].where.AND.find(
        (condition: { deadline?: { gte?: Date; lte?: Date } }) => condition.deadline,
      );
      expect(todayFilter.deadline.gte.getUTCHours()).toBe(0);
      expect(todayFilter.deadline.lte.getTime()).toBeGreaterThan(
        todayFilter.deadline.gte.getTime(),
      );

      await service.findAll(
        Object.assign(new QueryWorkOrdersDto(), { dueWindow: 'upcoming' as const }),
        manager,
      );

      expect(prisma.workOrder.findMany.mock.calls[1]?.[0].where.AND).toContainEqual({
        deadline: { gt: expect.any(Date) },
      });
    });

    it('marks a job overdue only while its deadline has passed and it is active', async () => {
      const past = new Date(Date.now() - DAY_MS);
      const future = new Date(Date.now() + DAY_MS);

      prisma.workOrder.count.mockResolvedValue(3);
      prisma.workOrder.findMany.mockResolvedValue([
        buildDetail({ status: WorkOrderStatus.IN_PROGRESS, deadline: past }),
        buildDetail({ status: WorkOrderStatus.COMPLETED, deadline: past }),
        buildDetail({ status: WorkOrderStatus.ASSIGNED, deadline: future }),
      ]);

      const page = await service.findAll(new QueryWorkOrdersDto(), admin);

      expect(page.data.map((row) => row.isOverdue)).toEqual([true, false, false]);
    });
  });

  describe('images', () => {
    const PNG = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
    ]);
    const image = {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      imageUrl: `/work-orders/${WORK_ORDER_ID}/images/cccccccc-cccc-4ccc-8ccc-cccccccccccc/content`,
      originalFilename: 'joint.png',
      mimeType: 'image/png',
      fileSize: 12,
      createdAt: new Date('2026-11-28T10:00:00.000Z'),
    };

    it('stores evidence uploaded by the assigned technician', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(buildAccessRow());
      storage.save.mockResolvedValue({
        key: '0f8fad5b-d9cb-469f-a165-70867728950e.png',
        size: 12,
      });
      prisma.workOrderImage.createMany.mockResolvedValue({ count: 1 });
      prisma.workOrderImage.findMany.mockResolvedValue([image]);

      await expect(
        service.addImages(
          WORK_ORDER_ID,
          [
            {
              originalname: 'joint.png',
              mimetype: 'image/png',
              size: 12,
              buffer: PNG,
            },
          ],
          technician,
        ),
      ).resolves.toEqual([image]);

      expect(prisma.workOrderImage.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            workOrderId: WORK_ORDER_ID,
            originalFilename: 'joint.png',
            mimeType: 'image/png',
          }),
        ],
      });
    });

    it('refuses a requester who may read the job but not add evidence', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(buildAccessRow());

      await expect(
        service.addImages(WORK_ORDER_ID, [], requester),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(storage.save).not.toHaveBeenCalled();
    });

    it('streams a photo to the requester who filed the request', async () => {
      prisma.workOrder.findUnique.mockResolvedValue(buildAccessRow());
      prisma.workOrderImage.findFirst.mockResolvedValue({
        storageKey: '0f8fad5b-d9cb-469f-a165-70867728950e.png',
        mimeType: 'image/png',
        originalFilename: 'joint.png',
      });
      const stream = { readable: true };
      storage.open.mockResolvedValue({ stream, size: 12 });

      await expect(
        service.openImage(WORK_ORDER_ID, image.id, requester),
      ).resolves.toEqual({
        stream,
        size: 12,
        mimeType: 'image/png',
        filename: 'joint.png',
      });
    });
  });

  describe('findOverdue', () => {
    it('forces the overdue bucket and sorts by deadline', async () => {
      prisma.workOrder.count.mockResolvedValue(0);
      prisma.workOrder.findMany.mockResolvedValue([]);

      await service.findOverdue(new QueryWorkOrdersDto(), manager);

      const args = prisma.workOrder.findMany.mock.calls[0]?.[0];
      expect(args?.orderBy).toEqual({ deadline: 'asc' });
      expect(args?.where.AND).toContainEqual({
        deadline: { lt: expect.any(Date) },
      });
    });
  });

  describe('findMyWorkOrders', () => {
    it('returns the technician’s own queue', async () => {
      prisma.workOrder.count.mockResolvedValue(0);
      prisma.workOrder.findMany.mockResolvedValue([]);

      await service.findMyWorkOrders(new QueryWorkOrdersDto(), technician);

      expect(prisma.workOrder.findMany.mock.calls[0]?.[0].where.AND).toContainEqual({
        technicianId: TECHNICIAN_ID,
      });
    });

    it('refuses other roles', async () => {
      await expect(
        service.findMyWorkOrders(new QueryWorkOrdersDto(), manager),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('technicianWorkload', () => {
    it('reports active and overdue counts for the manager’s technicians', async () => {
      prisma.user.findMany.mockResolvedValue([
        {
          id: TECHNICIAN_ID,
          firstName: 'Thabo',
          lastName: 'Dlamini',
          email: 'tech@fixtrack.test',
          buildingId: BUILDING_ID,
        },
      ]);
      prisma.workOrder.groupBy
        .mockResolvedValueOnce([{ technicianId: TECHNICIAN_ID, _count: { _all: 4 } }])
        .mockResolvedValueOnce([{ technicianId: TECHNICIAN_ID, _count: { _all: 2 } }]);

      const workload = await service.technicianWorkload(
        new QueryWorkOrdersDto(),
        manager,
      );

      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ buildingId: { in: [BUILDING_ID] } }),
        }),
      );
      expect(workload).toEqual([
        {
          technicianId: TECHNICIAN_ID,
          firstName: 'Thabo',
          lastName: 'Dlamini',
          email: 'tech@fixtrack.test',
          buildingId: BUILDING_ID,
          activeWorkOrders: 4,
          overdueWorkOrders: 2,
        },
      ]);
    });

    it('returns nothing when the building has no technicians', async () => {
      prisma.user.findMany.mockResolvedValue([]);

      await expect(
        service.technicianWorkload(new QueryWorkOrdersDto(), manager),
      ).resolves.toEqual([]);
      expect(prisma.workOrder.groupBy).not.toHaveBeenCalled();
    });

    it('applies the requested page and limit to the technician list', async () => {
      prisma.user.findMany.mockResolvedValue([]);
      const query = Object.assign(new QueryWorkOrdersDto(), {
        page: 3,
        limit: 5,
      });

      await service.technicianWorkload(query, manager);

      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 5 }),
      );
    });

    it('refuses a requester', async () => {
      await expect(
        service.technicianWorkload(new QueryWorkOrdersDto(), requester),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses a building outside the manager scope', async () => {
      await expect(
        service.technicianWorkload(
          Object.assign(new QueryWorkOrdersDto(), {
            buildingId: OTHER_BUILDING_ID,
          }),
          manager,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
