/**
 * The auditable projection of each entity.
 *
 * A snapshot is an explicit allow-list, never a spread of the Prisma row: a
 * password hash or a storage key added to a model later must not silently
 * appear in the audit trail.
 */

export const USER_AUDIT_FIELDS = [
  'firstName',
  'lastName',
  'email',
  'phoneNumber',
  'role',
  'status',
  'buildingId',
] as const;

export const BUILDING_AUDIT_FIELDS = [
  'name',
  'code',
  'address',
  'managerId',
] as const;

export const MAINTENANCE_REQUEST_AUDIT_FIELDS = [
  'title',
  'description',
  'category',
  'priority',
  'status',
  'assignedTechnicianId',
  'buildingId',
] as const;

export const WORK_ORDER_AUDIT_FIELDS = [
  'title',
  'description',
  'instructions',
  'priority',
  'status',
  'technicianId',
  'scheduledStartDate',
  'deadline',
  'acceptedAt',
  'startedAt',
  'completedAt',
  'completionNotes',
  'holdReason',
  'cancellationReason',
] as const;

export function userAuditValues(user: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  role?: string | null;
  status?: string | null;
  buildingId?: string | null;
}): Record<string, unknown> {
  return {
    firstName: user.firstName ?? null,
    lastName: user.lastName ?? null,
    email: user.email ?? null,
    phoneNumber: user.phoneNumber ?? null,
    role: user.role ?? null,
    status: user.status ?? null,
    buildingId: user.buildingId ?? null,
  };
}

export function buildingAuditValues(building: {
  name?: string | null;
  code?: string | null;
  address?: string | null;
  managerId?: string | null;
}): Record<string, unknown> {
  return {
    name: building.name ?? null,
    code: building.code ?? null,
    address: building.address ?? null,
    managerId: building.managerId ?? null,
  };
}

export function maintenanceRequestAuditValues(request: {
  title?: string | null;
  description?: string | null;
  category?: string | null;
  priority?: string | null;
  status?: string | null;
  assignedTechnicianId?: string | null;
  buildingId?: string | null;
}): Record<string, unknown> {
  return {
    title: request.title ?? null,
    description: request.description ?? null,
    category: request.category ?? null,
    priority: request.priority ?? null,
    status: request.status ?? null,
    assignedTechnicianId: request.assignedTechnicianId ?? null,
    buildingId: request.buildingId ?? null,
  };
}

export function workOrderAuditValues(workOrder: {
  title?: string | null;
  description?: string | null;
  instructions?: string | null;
  priority?: string | null;
  status?: string | null;
  technicianId?: string | null;
  scheduledStartDate?: Date | string | null;
  deadline?: Date | string | null;
  acceptedAt?: Date | string | null;
  startedAt?: Date | string | null;
  completedAt?: Date | string | null;
  completionNotes?: string | null;
  holdReason?: string | null;
  cancellationReason?: string | null;
}): Record<string, unknown> {
  return {
    title: workOrder.title ?? null,
    description: workOrder.description ?? null,
    instructions: workOrder.instructions ?? null,
    priority: workOrder.priority ?? null,
    status: workOrder.status ?? null,
    technicianId: workOrder.technicianId ?? null,
    scheduledStartDate: workOrder.scheduledStartDate ?? null,
    deadline: workOrder.deadline ?? null,
    acceptedAt: workOrder.acceptedAt ?? null,
    startedAt: workOrder.startedAt ?? null,
    completedAt: workOrder.completedAt ?? null,
    completionNotes: workOrder.completionNotes ?? null,
    holdReason: workOrder.holdReason ?? null,
    cancellationReason: workOrder.cancellationReason ?? null,
  };
}
