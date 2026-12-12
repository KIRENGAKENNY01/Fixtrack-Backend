import type { Prisma } from '../generated/prisma/client.js';

/**
 * The minimum projection authorization needs. `scheduledStartDate`, `deadline`
 * and `startedAt` are included because the service validates date windows and
 * the completion rule against them.
 */
export const workOrderAccessSelect = {
  id: true,
  maintenanceRequestId: true,
  buildingId: true,
  technicianId: true,
  status: true,
  startedAt: true,
  resumeStatus: true,
  scheduledStartDate: true,
  deadline: true,
  maintenanceRequest: { select: { createdById: true } },
} satisfies Prisma.WorkOrderSelect;

export type WorkOrderAccessRow = Prisma.WorkOrderGetPayload<{
  select: typeof workOrderAccessSelect;
}>;

/**
 * The access projection plus the fields an audit row diffs, so authorization
 * and the before/after snapshot share one query.
 */
export const workOrderAuditSelect = {
  ...workOrderAccessSelect,
  title: true,
  description: true,
  instructions: true,
  priority: true,
  acceptedAt: true,
  completedAt: true,
  completionNotes: true,
  holdReason: true,
  heldById: true,
  heldAt: true,
  resumeStatus: true,
  reviewNotes: true,
  reviewedAt: true,
  cancellationReason: true,
} satisfies Prisma.WorkOrderSelect;

export type WorkOrderAuditRow = Prisma.WorkOrderGetPayload<{
  select: typeof workOrderAuditSelect;
}>;

/** The maintenance request fields a new work order inherits and validates. */
export const workOrderRequestSelect = {
  id: true,
  title: true,
  buildingId: true,
  status: true,
  priority: true,
  assignedTechnicianId: true,
} satisfies Prisma.MaintenanceRequestSelect;

export type WorkOrderRequestRow = Prisma.MaintenanceRequestGetPayload<{
  select: typeof workOrderRequestSelect;
}>;

export const workOrderImageSelect = {
  id: true,
  imageUrl: true,
  originalFilename: true,
  mimeType: true,
  fileSize: true,
  createdAt: true,
} satisfies Prisma.WorkOrderImageSelect;

export const workOrderSubmissionImageSelect = {
  id: true,
  imageUrl: true,
  originalFilename: true,
  mimeType: true,
  fileSize: true,
  createdAt: true,
} satisfies Prisma.WorkOrderSubmissionImageSelect;

export const workOrderSubmissionSelect = {
  id: true,
  workOrderId: true,
  authorId: true,
  title: true,
  description: true,
  createdAt: true,
  author: { select: { id: true, firstName: true, lastName: true, email: true } },
  images: {
    select: workOrderSubmissionImageSelect,
    orderBy: { createdAt: 'asc' },
  },
  reviews: {
    select: {
      id: true,
      decision: true,
      notes: true,
      reviewerId: true,
      createdAt: true,
      reviewer: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.WorkOrderSubmissionSelect;

export type WorkOrderSubmissionView = Prisma.WorkOrderSubmissionGetPayload<{
  select: typeof workOrderSubmissionSelect;
}>;

export type WorkOrderImageMeta = Prisma.WorkOrderImageGetPayload<{
  select: typeof workOrderImageSelect;
}>;

const workOrderUserSummarySelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  role: true,
} satisfies Prisma.UserSelect;

/**
 * The work order shape returned by the API: relations are selected explicitly,
 * so password hashes and soft-delete markers cannot leak.
 */
export const workOrderSelect = {
  id: true,
  maintenanceRequestId: true,
  buildingId: true,
  technicianId: true,
  assignedById: true,
  title: true,
  description: true,
  instructions: true,
  priority: true,
  status: true,
  scheduledStartDate: true,
  deadline: true,
  acceptedAt: true,
  startedAt: true,
  completedAt: true,
  completionNotes: true,
  holdReason: true,
  heldById: true,
  heldAt: true,
  resumeStatus: true,
  reviewNotes: true,
  reviewedAt: true,
  cancellationReason: true,
  createdAt: true,
  updatedAt: true,
  technician: { select: workOrderUserSummarySelect },
  heldBy: { select: workOrderUserSummarySelect },
  assignedBy: { select: workOrderUserSummarySelect },
  building: { select: { id: true, name: true, code: true } },
  maintenanceRequest: {
    select: { id: true, title: true, status: true, category: true },
  },
  images: { select: workOrderImageSelect, orderBy: { createdAt: 'asc' } },
  submissions: {
    select: workOrderSubmissionSelect,
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.WorkOrderSelect;

export type WorkOrderDetail = Prisma.WorkOrderGetPayload<{
  select: typeof workOrderSelect;
}>;

/** What the API returns: the row plus the derived overdue flag. */
export type WorkOrderView = WorkOrderDetail & { isOverdue: boolean };
