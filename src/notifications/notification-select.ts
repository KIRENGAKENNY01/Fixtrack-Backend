import type { Prisma } from '../generated/prisma/client.js';

/** Everything a work order notification needs, and nothing a client may not see. */
export const workOrderNotificationSelect = {
  id: true,
  title: true,
  status: true,
  priority: true,
  deadline: true,
  instructions: true,
  cancellationReason: true,
  holdReason: true,
  technicianId: true,
  technician: {
    select: { id: true, firstName: true, lastName: true, email: true },
  },
  assignedBy: {
    select: { id: true, firstName: true, lastName: true, email: true, role: true },
  },
  building: {
    select: {
      id: true,
      name: true,
      code: true,
      managerId: true,
      manager: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
    },
  },
  maintenanceRequest: {
    select: { id: true, title: true, createdById: true },
  },
} satisfies Prisma.WorkOrderSelect;

export type WorkOrderNotificationRow = Prisma.WorkOrderGetPayload<{
  select: typeof workOrderNotificationSelect;
}>;

/** The maintenance request fields a requester notification needs. */
export const maintenanceRequestNotificationSelect = {
  id: true,
  title: true,
  status: true,
  category: true,
  priority: true,
  createdById: true,
  createdBy: { select: { id: true, firstName: true, email: true } },
  building: { select: { id: true, name: true } },
  assignedTechnician: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.MaintenanceRequestSelect;

export type MaintenanceRequestNotificationRow =
  Prisma.MaintenanceRequestGetPayload<{
    select: typeof maintenanceRequestNotificationSelect;
  }>;

/**
 * What the notification API returns. Delivery rows are summarised, and
 * `lastError` is deliberately absent: a transport error string can name an
 * internal host and is none of the recipient's business.
 */
export const notificationSelect = {
  id: true,
  type: true,
  channels: true,
  title: true,
  message: true,
  isRead: true,
  readAt: true,
  metadata: true,
  createdAt: true,
  deliveries: {
    select: { channel: true, status: true, attempts: true, sentAt: true },
    orderBy: { channel: 'asc' },
  },
} satisfies Prisma.NotificationSelect;

export type NotificationRow = Prisma.NotificationGetPayload<{
  select: typeof notificationSelect;
}>;
