import { Injectable } from '@nestjs/common';
import { UserRole } from '../../common/enums/user-role.enum.js';
import { NotificationType } from '../../common/enums/notification-type.enum.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  readPayload,
  type StoredDomainEvent,
  type WorkOrderEventPayload,
} from '../domain/notification-events.js';
import { NotificationWriterService } from '../notification-writer.service.js';
import {
  workOrderNotificationSelect,
  type WorkOrderNotificationRow,
} from '../notification-select.js';
import type { NotificationHandler } from './notification-handler.interface.js';

/** A person who can receive a notification. */
interface Recipient {
  id: string;
  firstName: string;
}

const WORK_ORDER_EVENT_TYPES = [
  'work-order.assigned',
  'work-order.reassigned',
  'work-order.details-updated',
  'work-order.accepted',
  'work-order.started',
  'work-order.on-hold',
  'work-order.resumed',
  'work-order.submitted',
  'work-order.changes-requested',
  'work-order.completed',
  'work-order.cancelled',
  'work-order.deadline-approaching',
  'work-order.overdue',
] as const;

function formatDate(value: Date | null): string {
  return value ? value.toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'no date';
}

function fullName(person: { firstName: string; lastName: string }): string {
  return `${person.firstName} ${person.lastName}`;
}

/**
 * Turns work order domain events into notifications.
 *
 * Technicians hear about their own jobs (assigned, changed, cancelled, due
 * soon); the facility manager responsible for the building hears about the
 * progress of the job (accepted, started, on hold, completed, overdue).
 */
@Injectable()
export class WorkOrderNotificationHandler implements NotificationHandler {
  readonly eventTypes = WORK_ORDER_EVENT_TYPES;

  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: NotificationWriterService,
  ) {}

  async handle(event: StoredDomainEvent): Promise<void> {
    const payload = readPayload<WorkOrderEventPayload>(event.payload);

    if (!payload.workOrderId) {
      return;
    }

    const workOrder = await this.prisma.workOrder.findUnique({
      where: { id: payload.workOrderId },
      select: workOrderNotificationSelect,
    });

    // Deleted or otherwise gone: there is nobody left to notify.
    if (!workOrder) {
      return;
    }

    switch (event.type) {
      case 'work-order.assigned':
        return this.notifyTechnician(workOrder, event, NotificationType.WORK_ORDER_ASSIGNED, {
          title: 'New work order assigned',
          message: `"${workOrder.title}" at ${workOrder.building.name} was assigned to you. Due ${formatDate(workOrder.deadline)}.`,
        });

      case 'work-order.reassigned':
        return this.notifyTechnician(workOrder, event, NotificationType.WORK_ORDER_REASSIGNED, {
          title: 'Work order reassigned to you',
          message: `"${workOrder.title}" at ${workOrder.building.name} was reassigned to you. The job restarts from the assignment, so accept it when you are ready.`,
        });

      case 'work-order.details-updated': {
        const changed = payload.changedFields?.length
          ? payload.changedFields.join(', ')
          : 'details';

        return this.notifyTechnician(workOrder, event, NotificationType.WORK_ORDER_DETAILS_UPDATED, {
          title: 'Work order updated',
          message: `The ${changed} of "${workOrder.title}" changed. Review the job before you continue.`,
        });
      }

      case 'work-order.cancelled':
        return this.notifyTechnician(workOrder, event, NotificationType.WORK_ORDER_CANCELLED, {
          title: 'Work order cancelled',
          message: `"${workOrder.title}" was cancelled${payload.reason ? `: ${payload.reason}` : '.'}`,
        });

      case 'work-order.deadline-approaching':
        return this.notifyTechnician(
          workOrder,
          event,
          NotificationType.WORK_ORDER_DEADLINE_APPROACHING,
          {
            title: 'Deadline approaching',
            message: `"${workOrder.title}" is due ${formatDate(workOrder.deadline)}.`,
          },
        );

      case 'work-order.accepted':
        return this.notifyManagers(workOrder, event, NotificationType.WORK_ORDER_ACCEPTED, {
          title: 'Work order accepted',
          message: `${this.technicianName(workOrder)} accepted "${workOrder.title}" at ${workOrder.building.name}.`,
        });

      case 'work-order.started':
        return this.notifyManagers(workOrder, event, NotificationType.WORK_ORDER_STARTED, {
          title: 'Work order started',
          message: `${this.technicianName(workOrder)} started "${workOrder.title}" at ${workOrder.building.name}.`,
        });

      case 'work-order.on-hold':
        return this.notifyTechnician(workOrder, event, NotificationType.WORK_ORDER_ON_HOLD, {
          title: 'Work order on hold',
          message: `"${workOrder.title}" is on hold${payload.reason ? `: ${payload.reason}` : '.'}`,
        });

      case 'work-order.resumed':
        return this.notifyTechnician(workOrder, event, NotificationType.WORK_ORDER_RESUMED, {
          title: 'Work order resumed',
          message: `"${workOrder.title}" at ${workOrder.building.name} can continue.`,
        });

      case 'work-order.submitted':
        return this.notifyManagers(workOrder, event, NotificationType.WORK_ORDER_SUBMITTED, {
          title: 'Work order ready for review',
          message: `${this.technicianName(workOrder)} submitted "${workOrder.title}" at ${workOrder.building.name} for your review.`,
        });

      case 'work-order.changes-requested':
        return this.notifyTechnician(
          workOrder,
          event,
          NotificationType.WORK_ORDER_CHANGES_REQUESTED,
          {
            title: 'Improvements requested',
            message: `The facility manager asked for improvements on "${workOrder.title}"${payload.reason ? `: ${payload.reason}` : '.'}`,
          },
        );

      case 'work-order.completed':
        return this.notifyManagers(workOrder, event, NotificationType.WORK_ORDER_COMPLETED, {
          title: 'Work order completed',
          message: `${this.technicianName(workOrder)} completed "${workOrder.title}" at ${workOrder.building.name}.`,
        });

      case 'work-order.overdue':
        return this.notifyManagers(workOrder, event, NotificationType.WORK_ORDER_OVERDUE, {
          title: 'Work order overdue',
          message: `"${workOrder.title}" at ${workOrder.building.name} was due ${formatDate(workOrder.deadline)} and is still open.`,
        });

      default:
        return;
    }
  }

  private async notifyTechnician(
    workOrder: WorkOrderNotificationRow,
    event: StoredDomainEvent,
    type: NotificationType,
    content: { title: string; message: string },
  ): Promise<void> {
    if (!workOrder.technician) {
      return;
    }

    await this.writer.write({
      event,
      recipientId: workOrder.technician.id,
      type,
      title: content.title,
      message: content.message,
      metadata: this.metadataFor(workOrder),
    });
  }

  /**
   * The manager who created the work order plus the manager of the building,
   * without notifying the same person twice or the technician themselves.
   */
  private async notifyManagers(
    workOrder: WorkOrderNotificationRow,
    event: StoredDomainEvent,
    type: NotificationType,
    content: { title: string; message: string },
  ): Promise<void> {
    const recipients = new Map<string, Recipient>();

    if (
      workOrder.assignedBy.role === UserRole.FACILITY_MANAGER ||
      workOrder.assignedBy.role === UserRole.ADMIN
    ) {
      recipients.set(workOrder.assignedBy.id, workOrder.assignedBy);
    }

    if (workOrder.building.manager) {
      recipients.set(workOrder.building.manager.id, workOrder.building.manager);
    }

    if (workOrder.technicianId) {
      recipients.delete(workOrder.technicianId);
    }

    for (const recipient of recipients.values()) {
      await this.writer.write({
        event,
        recipientId: recipient.id,
        type,
        title: content.title,
        message: content.message,
        metadata: this.metadataFor(workOrder),
      });
    }
  }

  private technicianName(workOrder: WorkOrderNotificationRow): string {
    return workOrder.technician ? fullName(workOrder.technician) : 'The technician';
  }

  /** Ids and a client route only: notifications never carry private detail. */
  private metadataFor(workOrder: WorkOrderNotificationRow): Record<string, unknown> {
    return {
      workOrderId: workOrder.id,
      maintenanceRequestId: workOrder.maintenanceRequest.id,
      buildingId: workOrder.building.id,
      actionPath: `/work-orders/${workOrder.id}`,
    };
  }
}
