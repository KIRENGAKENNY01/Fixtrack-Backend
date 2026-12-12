import { Test, type TestingModule } from '@nestjs/testing';
import { MaintenanceCategory } from '../../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../../common/enums/maintenance-status.enum.js';
import { NotificationType } from '../../common/enums/notification-type.enum.js';
import { UserRole } from '../../common/enums/user-role.enum.js';
import { WorkOrderStatus } from '../../common/enums/work-order-status.enum.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { StoredDomainEvent } from '../domain/notification-events.js';
import { NotificationWriterService } from '../notification-writer.service.js';
import { MaintenanceRequestNotificationHandler } from './maintenance-request-notification.handler.js';
import { WorkOrderNotificationHandler } from './work-order-notification.handler.js';

const WORK_ORDER_ID = '11111111-1111-4111-8111-111111111111';
const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const BUILDING_ID = '33333333-3333-4333-8333-333333333333';
const TECHNICIAN_ID = '44444444-4444-4444-8444-444444444444';
const MANAGER_ID = '55555555-5555-4555-8555-555555555555';
const REQUESTER_ID = '66666666-6666-4666-8666-666666666666';

function buildEvent(
  type: string,
  payload: Record<string, unknown>,
): StoredDomainEvent {
  return {
    id: 'event-1',
    type,
    aggregateType: type.startsWith('work-order') ? 'WorkOrder' : 'MaintenanceRequest',
    aggregateId: WORK_ORDER_ID,
    payload,
    occurredAt: new Date('2026-11-28T10:00:00.000Z'),
  };
}

function buildWorkOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: WORK_ORDER_ID,
    title: 'Replace the bathroom mixer tap',
    status: WorkOrderStatus.IN_PROGRESS,
    priority: MaintenancePriority.HIGH,
    deadline: new Date('2026-12-01T17:00:00.000Z'),
    instructions: 'Isolate the water first.',
    cancellationReason: null,
    holdReason: null,
    technicianId: TECHNICIAN_ID,
    technician: {
      id: TECHNICIAN_ID,
      firstName: 'Thabo',
      lastName: 'Dlamini',
      email: 'tech@fixtrack.test',
    },
    assignedBy: {
      id: MANAGER_ID,
      firstName: 'Maya',
      lastName: 'Mokoena',
      email: 'manager@fixtrack.test',
      role: UserRole.FACILITY_MANAGER,
    },
    building: {
      id: BUILDING_ID,
      name: 'Maple Tower',
      code: 'MPL',
      managerId: MANAGER_ID,
      manager: {
        id: MANAGER_ID,
        firstName: 'Maya',
        lastName: 'Mokoena',
        email: 'manager@fixtrack.test',
      },
    },
    maintenanceRequest: {
      id: REQUEST_ID,
      title: 'Leaking pipe in the bathroom',
      createdById: REQUESTER_ID,
    },
    ...overrides,
  };
}

function buildRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: REQUEST_ID,
    title: 'Leaking pipe in the bathroom',
    status: MaintenanceStatus.OPEN,
    category: MaintenanceCategory.PLUMBING,
    priority: MaintenancePriority.MEDIUM,
    createdById: REQUESTER_ID,
    createdBy: {
      id: REQUESTER_ID,
      firstName: 'Rudo',
      email: 'requester@fixtrack.test',
    },
    building: { id: BUILDING_ID, name: 'Maple Tower' },
    assignedTechnician: {
      id: TECHNICIAN_ID,
      firstName: 'Thabo',
      lastName: 'Dlamini',
    },
    ...overrides,
  };
}

describe('WorkOrderNotificationHandler', () => {
  let handler: WorkOrderNotificationHandler;
  let prisma: { workOrder: { findUnique: ReturnType<typeof vi.fn> } };
  let writer: { write: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    prisma = { workOrder: { findUnique: vi.fn() } };
    writer = { write: vi.fn().mockResolvedValue('notification-1') };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkOrderNotificationHandler,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationWriterService, useValue: writer },
      ],
    }).compile();

    handler = module.get(WorkOrderNotificationHandler);
  });

  it('subscribes to every work order event', () => {
    expect(handler.eventTypes).toEqual(
      expect.arrayContaining([
        'work-order.assigned',
        'work-order.reassigned',
        'work-order.cancelled',
        'work-order.completed',
        'work-order.overdue',
      ]),
    );
  });

  it('notifies the technician when a job is assigned', async () => {
    prisma.workOrder.findUnique.mockResolvedValue(buildWorkOrder());

    await handler.handle(
      buildEvent('work-order.assigned', { workOrderId: WORK_ORDER_ID }),
    );

    expect(writer.write).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: TECHNICIAN_ID,
        type: NotificationType.WORK_ORDER_ASSIGNED,
        title: 'New work order assigned',
        message: expect.stringContaining('Replace the bathroom mixer tap'),
        metadata: {
          workOrderId: WORK_ORDER_ID,
          maintenanceRequestId: REQUEST_ID,
          buildingId: BUILDING_ID,
          actionPath: `/work-orders/${WORK_ORDER_ID}`,
        },
      }),
    );
  });

  it('tells the technician why a job was cancelled', async () => {
    prisma.workOrder.findUnique.mockResolvedValue(buildWorkOrder());

    await handler.handle(
      buildEvent('work-order.cancelled', {
        workOrderId: WORK_ORDER_ID,
        reason: 'The requester withdrew the report',
      }),
    );

    expect(writer.write).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: TECHNICIAN_ID,
        type: NotificationType.WORK_ORDER_CANCELLED,
        message: expect.stringContaining('The requester withdrew the report'),
      }),
    );
  });

  it('names the changed fields on a details update', async () => {
    prisma.workOrder.findUnique.mockResolvedValue(buildWorkOrder());

    await handler.handle(
      buildEvent('work-order.details-updated', {
        workOrderId: WORK_ORDER_ID,
        changedFields: ['instructions', 'deadline'],
      }),
    );

    expect(writer.write).toHaveBeenCalledWith(
      expect.objectContaining({
        type: NotificationType.WORK_ORDER_DETAILS_UPDATED,
        message: expect.stringContaining('instructions, deadline'),
      }),
    );
  });

  it('notifies the manager once when the technician accepts', async () => {
    prisma.workOrder.findUnique.mockResolvedValue(buildWorkOrder());

    await handler.handle(
      buildEvent('work-order.accepted', { workOrderId: WORK_ORDER_ID }),
    );

    // assignedBy and the building manager are the same person here, and the
    // technician is never told about their own action.
    expect(writer.write).toHaveBeenCalledTimes(1);
    expect(writer.write).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: MANAGER_ID,
        type: NotificationType.WORK_ORDER_ACCEPTED,
        message: expect.stringContaining('Thabo Dlamini accepted'),
      }),
    );
  });

  it('notifies both the assigner and the building manager when they differ', async () => {
    prisma.workOrder.findUnique.mockResolvedValue(
      buildWorkOrder({
        building: {
          id: BUILDING_ID,
          name: 'Maple Tower',
          code: 'MPL',
          managerId: 'other-manager',
          manager: {
            id: '77777777-7777-4777-8777-777777777777',
            firstName: 'Naledi',
            lastName: 'Pule',
            email: 'naledi@fixtrack.test',
          },
        },
      }),
    );

    await handler.handle(
      buildEvent('work-order.completed', { workOrderId: WORK_ORDER_ID }),
    );

    expect(writer.write).toHaveBeenCalledTimes(2);
    expect(writer.write.mock.calls.map((call) => call[0].recipientId)).toEqual([
      MANAGER_ID,
      '77777777-7777-4777-8777-777777777777',
    ]);
  });

  it('notifies the manager about an overdue job, not the technician', async () => {
    prisma.workOrder.findUnique.mockResolvedValue(buildWorkOrder());

    await handler.handle(
      buildEvent('work-order.overdue', { workOrderId: WORK_ORDER_ID }),
    );

    expect(writer.write).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: MANAGER_ID,
        type: NotificationType.WORK_ORDER_OVERDUE,
      }),
    );
    expect(writer.write).not.toHaveBeenCalledWith(
      expect.objectContaining({ recipientId: TECHNICIAN_ID }),
    );
  });

  it('skips an assignment event for a job that has no technician', async () => {
    prisma.workOrder.findUnique.mockResolvedValue(
      buildWorkOrder({ technicianId: null, technician: null }),
    );

    await handler.handle(
      buildEvent('work-order.assigned', { workOrderId: WORK_ORDER_ID }),
    );

    expect(writer.write).not.toHaveBeenCalled();
  });

  it('ignores an event whose work order is gone or unknown', async () => {
    prisma.workOrder.findUnique.mockResolvedValue(null);
    await handler.handle(
      buildEvent('work-order.assigned', { workOrderId: WORK_ORDER_ID }),
    );

    prisma.workOrder.findUnique.mockResolvedValue(buildWorkOrder());
    await handler.handle(buildEvent('work-order.teleported', { workOrderId: WORK_ORDER_ID }));

    expect(writer.write).not.toHaveBeenCalled();
  });
});

describe('MaintenanceRequestNotificationHandler', () => {
  let handler: MaintenanceRequestNotificationHandler;
  let prisma: { maintenanceRequest: { findUnique: ReturnType<typeof vi.fn> } };
  let writer: { write: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    prisma = { maintenanceRequest: { findUnique: vi.fn() } };
    writer = { write: vi.fn().mockResolvedValue('notification-1') };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MaintenanceRequestNotificationHandler,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationWriterService, useValue: writer },
      ],
    }).compile();

    handler = module.get(MaintenanceRequestNotificationHandler);
  });

  it('acknowledges a new request to the requester', async () => {
    prisma.maintenanceRequest.findUnique.mockResolvedValue(buildRequest());

    await handler.handle(
      buildEvent('maintenance-request.created', { requestId: REQUEST_ID }),
    );

    expect(writer.write).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: REQUESTER_ID,
        type: NotificationType.MAINTENANCE_REQUEST_RECEIVED,
        message: expect.stringContaining('Maple Tower'),
        metadata: expect.objectContaining({
          maintenanceRequestId: REQUEST_ID,
          actionPath: `/maintenance-requests/${REQUEST_ID}`,
        }),
      }),
    );
  });

  it.each([
    ['approved', MaintenanceStatus.OPEN, MaintenanceStatus.IN_PROGRESS, NotificationType.MAINTENANCE_REQUEST_APPROVED],
    ['paused', MaintenanceStatus.IN_PROGRESS, MaintenanceStatus.ON_HOLD, NotificationType.MAINTENANCE_REQUEST_INFO_REQUIRED],
    ['resolved', MaintenanceStatus.IN_PROGRESS, MaintenanceStatus.RESOLVED, NotificationType.MAINTENANCE_REQUEST_RESOLVED],
    ['closed after work', MaintenanceStatus.RESOLVED, MaintenanceStatus.CLOSED, NotificationType.MAINTENANCE_REQUEST_CLOSED],
    ['declined', MaintenanceStatus.OPEN, MaintenanceStatus.CLOSED, NotificationType.MAINTENANCE_REQUEST_REJECTED],
  ])(
    'maps a %s transition onto the matching notification type',
    async (_label, from, to, expected) => {
      prisma.maintenanceRequest.findUnique.mockResolvedValue(buildRequest({ status: to }));

      await handler.handle(
        buildEvent('maintenance-request.status-changed', {
          requestId: REQUEST_ID,
          from,
          to,
        }),
      );

      expect(writer.write).toHaveBeenCalledWith(
        expect.objectContaining({ recipientId: REQUESTER_ID, type: expected }),
      );
    },
  );

  it('names the technician assigned to the request', async () => {
    prisma.maintenanceRequest.findUnique.mockResolvedValue(buildRequest());

    await handler.handle(
      buildEvent('maintenance-request.assigned', {
        requestId: REQUEST_ID,
        technicianId: TECHNICIAN_ID,
      }),
    );

    expect(writer.write).toHaveBeenCalledWith(
      expect.objectContaining({
        type: NotificationType.MAINTENANCE_REQUEST_ASSIGNED,
        message: expect.stringContaining('Thabo Dlamini'),
      }),
    );
  });

  it('ignores a status change without a target status', async () => {
    prisma.maintenanceRequest.findUnique.mockResolvedValue(buildRequest());

    await handler.handle(
      buildEvent('maintenance-request.status-changed', { requestId: REQUEST_ID }),
    );

    expect(writer.write).not.toHaveBeenCalled();
  });
});
