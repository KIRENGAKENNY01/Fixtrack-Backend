import type { Prisma } from '../generated/prisma/client.js';

/**
 * The minimum projection resource-level authorization needs. Keeping it small
 * means an ownership check never drags a full request (and its images) along.
 */
export const requestAccessSelect = {
  id: true,
  createdById: true,
  buildingId: true,
  assignedTechnicianId: true,
  status: true,
} satisfies Prisma.MaintenanceRequestSelect;

export type RequestAccessRow = Prisma.MaintenanceRequestGetPayload<{
  select: typeof requestAccessSelect;
}>;

/**
 * The access projection plus the fields an audit row diffs. Loading them with
 * the authorization query keeps "check then change then audit" to one read.
 */
export const requestAuditSelect = {
  ...requestAccessSelect,
  title: true,
  description: true,
  category: true,
  priority: true,
} satisfies Prisma.MaintenanceRequestSelect;

export type RequestAuditRow = Prisma.MaintenanceRequestGetPayload<{
  select: typeof requestAuditSelect;
}>;

export const maintenanceImageSelect = {
  id: true,
  imageUrl: true,
  originalFilename: true,
  mimeType: true,
  fileSize: true,
  createdAt: true,
} satisfies Prisma.MaintenanceImageSelect;

export type MaintenanceImageMeta = Prisma.MaintenanceImageGetPayload<{
  select: typeof maintenanceImageSelect;
}>;

const commentAuthorSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  role: true,
} satisfies Prisma.UserSelect;

/** A reply on a request, with just enough about its author to render it. */
export const requestCommentSelect = {
  id: true,
  requestId: true,
  authorId: true,
  body: true,
  createdAt: true,
  author: { select: commentAuthorSelect },
} satisfies Prisma.MaintenanceRequestCommentSelect;

export type RequestCommentView = Prisma.MaintenanceRequestCommentGetPayload<{
  select: typeof requestCommentSelect;
}>;

const requestUserSummarySelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  role: true,
} satisfies Prisma.UserSelect;

/**
 * The request shape returned by the API: relations are selected explicitly so
 * password hashes, storage keys and soft-delete markers cannot leak.
 */
export const maintenanceRequestSelect = {
  id: true,
  title: true,
  description: true,
  category: true,
  priority: true,
  status: true,
  createdById: true,
  buildingId: true,
  assignedTechnicianId: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: requestUserSummarySelect },
  assignedTechnician: { select: requestUserSummarySelect },
  building: { select: { id: true, name: true, code: true } },
  images: { select: maintenanceImageSelect, orderBy: { createdAt: 'asc' } },
  workOrders: { select: { id: true, title: true, status: true }, orderBy: { createdAt: 'desc' } },
} satisfies Prisma.MaintenanceRequestSelect;

export type MaintenanceRequestDetail = Prisma.MaintenanceRequestGetPayload<{
  select: typeof maintenanceRequestSelect;
}>;
