import { Injectable } from '@nestjs/common';
import { MaintenanceStatus } from '../../common/enums/maintenance-status.enum.js';
import { NotificationType } from '../../common/enums/notification-type.enum.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  readPayload,
  type MaintenanceRequestEventPayload,
  type StoredDomainEvent,
} from '../domain/notification-events.js';
import {
  maintenanceRequestNotificationSelect,
  type MaintenanceRequestNotificationRow,
} from '../notification-select.js';
import { NotificationWriterService } from '../notification-writer.service.js';
import type { NotificationHandler } from './notification-handler.interface.js';

const MAINTENANCE_REQUEST_EVENT_TYPES = [
  'maintenance-request.created',
  'maintenance-request.status-changed',
  'maintenance-request.assigned',
] as const;

interface StatusNotification {
  type: NotificationType;
  title: string;
  message: string;
}

/**
 * Maps a request transition onto what the requester needs to know.
 *
 * The request lifecycle has no APPROVED or REJECTED state, so the closest
 * honest mapping is used: work starting means the request was accepted, and a
 * request closed straight from OPEN was declined without any work being done.
 */
export function describeStatusChange(
  from: MaintenanceStatus | undefined,
  to: MaintenanceStatus,
  request: MaintenanceRequestNotificationRow,
): StatusNotification | null {
  const title = `"${request.title}"`;

  switch (to) {
    case MaintenanceStatus.IN_PROGRESS:
      return from === MaintenanceStatus.OPEN
        ? {
            type: NotificationType.MAINTENANCE_REQUEST_APPROVED,
            title: 'Request approved',
            message: `${title} was approved and maintenance work has started.`,
          }
        : {
            type: NotificationType.MAINTENANCE_REQUEST_APPROVED,
            title: 'Work resumed',
            message: `Work on ${title} has resumed.`,
          };

    case MaintenanceStatus.ON_HOLD:
      return {
        type: NotificationType.MAINTENANCE_REQUEST_INFO_REQUIRED,
        title: 'Work paused',
        message: `Work on ${title} is paused. The maintenance team may need more information or access from you.`,
      };

    case MaintenanceStatus.RESOLVED:
      return {
        type: NotificationType.MAINTENANCE_REQUEST_RESOLVED,
        title: 'Request resolved',
        message: `${title} has been marked as resolved.`,
      };

    case MaintenanceStatus.CLOSED:
      return from === MaintenanceStatus.OPEN
        ? {
            type: NotificationType.MAINTENANCE_REQUEST_REJECTED,
            title: 'Request closed',
            message: `${title} was closed without maintenance work. Contact your facility manager if that is unexpected.`,
          }
        : {
            type: NotificationType.MAINTENANCE_REQUEST_CLOSED,
            title: 'Request closed',
            message: `${title} has been closed.`,
          };

    default:
      return null;
  }
}

/**
 * Tells the requester what happened to the request they filed. Only the
 * requester is notified here: assigning a technician also creates a work order,
 * which is what the technician is told about.
 */
@Injectable()
export class MaintenanceRequestNotificationHandler implements NotificationHandler {
  readonly eventTypes = MAINTENANCE_REQUEST_EVENT_TYPES;

  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: NotificationWriterService,
  ) {}

  async handle(event: StoredDomainEvent): Promise<void> {
    const payload = readPayload<MaintenanceRequestEventPayload>(event.payload);

    if (!payload.requestId) {
      return;
    }

    const request = await this.prisma.maintenanceRequest.findUnique({
      where: { id: payload.requestId },
      select: maintenanceRequestNotificationSelect,
    });

    if (!request) {
      return;
    }

    if (event.type === 'maintenance-request.created') {
      await this.write(
        request,
        event,
        NotificationType.MAINTENANCE_REQUEST_RECEIVED,
        'Maintenance request received',
        `We received "${request.title}" for ${request.building.name}. A facility manager will review it.`,
      );
      return;
    }

    if (event.type === 'maintenance-request.assigned') {
      const technician = request.assignedTechnician
        ? `${request.assignedTechnician.firstName} ${request.assignedTechnician.lastName}`
        : 'A technician';

      await this.write(
        request,
        event,
        NotificationType.MAINTENANCE_REQUEST_ASSIGNED,
        'Technician assigned',
        `${technician} was assigned to "${request.title}".`,
      );
      return;
    }

    if (!payload.to) {
      return;
    }

    const notification = describeStatusChange(payload.from, payload.to, request);

    if (!notification) {
      return;
    }

    await this.write(
      request,
      event,
      notification.type,
      notification.title,
      notification.message,
    );
  }

  private async write(
    request: MaintenanceRequestNotificationRow,
    event: StoredDomainEvent,
    type: NotificationType,
    title: string,
    message: string,
  ): Promise<void> {
    await this.writer.write({
      event,
      recipientId: request.createdBy.id,
      type,
      title,
      message,
      metadata: {
        maintenanceRequestId: request.id,
        buildingId: request.building.id,
        actionPath: `/maintenance-requests/${request.id}`,
      },
    });
  }
}
