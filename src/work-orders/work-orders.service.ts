import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { Prisma } from '../generated/prisma/client.js';
import { AuditLogService } from '../activity-logs/audit-log.service.js';
import { diffAuditFields } from '../activity-logs/audit-diff.js';
import { workOrderAuditValues } from '../activity-logs/audit-snapshots.js';
import { ActivityAction } from '../common/enums/activity-action.enum.js';
import { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import { MaintenanceStatus } from '../common/enums/maintenance-status.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import { UserStatus } from '../common/enums/user-status.enum.js';
import { WorkOrderStatus } from '../common/enums/work-order-status.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { buildingsManagedBy } from '../common/policies/building-scope.js';
import { canTransitionMaintenanceStatus } from '../common/policies/maintenance-request-policy.js';
import {
  ACTIVE_WORK_ORDER_STATUSES,
  canChangeWorkOrderStatus,
  canCreateWorkOrder,
  canManageWorkOrder,
  canTransitionWorkOrder,
  canUploadWorkOrderImages,
  canViewTechnicianWorkload,
  canViewWorkOrder,
  canWorkInBuilding,
  isOrganisationWide,
  isWorkOrderOverdue,
  isWorkOrderTerminal,
} from '../common/policies/work-order-policy.js';
import {
  assertUploadedImages,
  type UploadedImageFile,
} from '../common/storage/image-upload.util.js';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../common/storage/storage.interface.js';
import { DomainEventsService } from '../notifications/domain/domain-events.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AssignWorkOrderTechnicianDto } from './dto/assign-work-order-technician.dto.js';
import type { CancelWorkOrderDto } from './dto/cancel-work-order.dto.js';
import type { CreateWorkOrderDto } from './dto/create-work-order.dto.js';
import type { HoldWorkOrderDto } from './dto/hold-work-order.dto.js';
import type { ReviewWorkOrderDto } from './dto/review-work-order.dto.js';
import type { SubmitWorkOrderDto } from './dto/submit-work-order.dto.js';
import { QueryWorkOrdersDto } from './dto/query-work-orders.dto.js';
import type { UpdateWorkOrderDto } from './dto/update-work-order.dto.js';
import type { UpdateWorkOrderStatusDto } from './dto/update-work-order-status.dto.js';
import {
  workOrderAuditSelect,
  workOrderImageSelect,
  workOrderRequestSelect,
  workOrderSelect,
  workOrderSubmissionSelect,
  type WorkOrderAuditRow,
  type WorkOrderDetail,
  type WorkOrderImageMeta,
  type WorkOrderSubmissionView,
  type WorkOrderView,
} from './work-order-select.js';
import { WorkOrderReviewDecision } from '../generated/prisma/enums.js';

export interface PaginatedWorkOrders {
  data: WorkOrderView[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface WorkOrderImageContent {
  stream: Readable;
  size: number;
  mimeType: string;
  filename: string;
}

export interface TechnicianWorkloadEntry {
  technicianId: string;
  firstName: string;
  lastName: string;
  email: string;
  buildingId: string | null;
  activeWorkOrders: number;
  overdueWorkOrders: number;
}

/**
 * The domain event a status change implies. A change without an entry (for
 * example PENDING → ASSIGNED, which the assignment route already announces)
 * notifies nobody.
 */
const STATUS_EVENT_TYPES: Partial<
  Record<
    WorkOrderStatus,
    'work-order.started' | 'work-order.on-hold' | 'work-order.resumed'
  >
> = {
  [WorkOrderStatus.IN_PROGRESS]: 'work-order.started',
  [WorkOrderStatus.ON_HOLD]: 'work-order.on-hold',
};

/** Start of the current day in UTC, matching how instants are stored. */
function startOfUtcDay(now: Date): Date {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

/** The last millisecond of the current UTC day. */
function endOfUtcDay(now: Date): Date {
  const end = startOfUtcDay(now);
  end.setUTCDate(end.getUTCDate() + 1);
  return new Date(end.getTime() - 1);
}

@Injectable()
export class WorkOrdersService {
  private readonly logger = new Logger(WorkOrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventsService,
    private readonly audit: AuditLogService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {}

  /**
   * Creates the job for an approved request. The creator always comes from the
   * token; the building and priority are inherited from the request rather than
   * trusted from the body.
   */
  async create(
    dto: CreateWorkOrderDto,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    if (!canCreateWorkOrder(actor)) {
      throw new ForbiddenException('Your role cannot create work orders');
    }

    const request = await this.prisma.maintenanceRequest.findUnique({
      where: { id: dto.maintenanceRequestId },
      select: workOrderRequestSelect,
    });

    if (!request) {
      throw new NotFoundException('Maintenance request not found');
    }

    if (!canWorkInBuilding(actor, request.buildingId)) {
      throw new ForbiddenException(
        'You cannot create a work order for this building',
      );
    }

    if (request.status === MaintenanceStatus.CLOSED) {
      throw new ConflictException(
        'A closed maintenance request cannot be turned into a work order',
      );
    }

    const scheduledStartDate = this.parseDate(dto.scheduledStartDate);
    const deadline = this.parseDate(dto.deadline);
    this.assertDeadlineAfterStart(scheduledStartDate, deadline);

    const technician = dto.technicianId
      ? await this.assertAssignableTechnician(dto.technicianId, request.buildingId)
      : null;

    this.logger.log(`Creating work order for request ${request.id}.`);
    const result = await this.prisma.$transaction(async (tx) => {
      // Serialise competing creations for the same request: the row lock makes
      // the "no active work order yet" check safe under concurrency, so two
      // managers cannot both create an active job for one request.
      await tx.$queryRaw`SELECT id FROM maintenance_requests WHERE id = ${request.id}::uuid FOR UPDATE`;

      const active = await tx.workOrder.findFirst({
        where: {
          maintenanceRequestId: request.id,
          status: { in: [...ACTIVE_WORK_ORDER_STATUSES] },
        },
        select: { id: true },
      });

      if (active) {
        throw new ConflictException(
          'This maintenance request already has an active work order',
        );
      }

      const created = await tx.workOrder.create({
        data: {
          maintenanceRequestId: request.id,
          buildingId: request.buildingId,
          assignedById: actor.id,
          technicianId: technician?.id ?? null,
          title: dto.title ?? request.title,
          description: dto.description,
          instructions: dto.instructions,
          priority: dto.priority ?? request.priority,
          status: technician ? WorkOrderStatus.ASSIGNED : WorkOrderStatus.PENDING,
          scheduledStartDate,
          deadline,
        },
        select: workOrderSelect,
      });

      // The audit rows join the same transaction: a job cannot exist without a
      // record of who created it and who was handed it.
      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.WORK_ORDER_CREATED,
          entityType: ActivityEntityType.WORK_ORDER,
          entityId: created.id,
          buildingId: created.buildingId,
          description: `Created work order "${created.title}"`,
          newValues: workOrderAuditValues(created),
        }),
      });

      if (technician) {
        await tx.activityLog.create({
          data: this.audit.prepare({
            actor,
            action: ActivityAction.WORK_ORDER_TECHNICIAN_ASSIGNED,
            entityType: ActivityEntityType.WORK_ORDER,
            entityId: created.id,
            buildingId: created.buildingId,
            description: `Assigned a technician to work order "${created.title}"`,
            previousValues: { technicianId: null },
            newValues: { technicianId: technician.id },
          }),
        });
      }

      // The assignment event joins the transaction that created the row, so a
      // crash after the commit cannot leave the technician uninformed.
      if (technician) {
        await tx.outboxEvent.create({
          data: this.events.prepare({
            type: 'work-order.assigned',
            payload: { workOrderId: created.id },
          }).data,
        });

        // Deliberate lifecycle sync: the request and the job stay separate
        // records, but the person responsible for the job is the person the
        // request now names.
        await this.syncRequestLifecycle(
          tx,
          {
            id: created.id,
            title: created.title,
            maintenanceRequestId: request.id,
          },
          actor,
          { technicianId: technician.id },
        );
      }

      return this.toView(created);
    });
    this.logger.log(`Work order ${result.id} created.`);
    return result;
  }

  // async findAll(
  //   query: QueryWorkOrdersDto,
  //   actor: AuthenticatedUser,
  // ): Promise<PaginatedWorkOrders> {
  //   // where is used to specify which database records you want to retrieve.
  //   const where = this.buildWhere(query, actor);
  //   const skip = (query.page - 1) * query.limit;

  //   const [total, rows] = await Promise.all([
  //     this.prisma.workOrder.count({ where }),
  //     this.prisma.workOrder.findMany({
  //       where,
  //       select: workOrderSelect,
  //       orderBy: { [query.sortBy]: query.sortOrder },
  //       skip,
  //       take: query.limit,
  //     }),
  //   ]);

  //   const now = new Date();

  //   return {
  //     data: rows.map((row) => this.toView(row, now)),
  //     meta: {
  //       page: query.page,
  //       limit: query.limit,
  //       total,
  //       totalPages: Math.ceil(total / query.limit),
  //     },
  //   };
  // }

  async findAll(
  query: QueryWorkOrdersDto,
  actor: AuthenticatedUser,
): Promise<PaginatedWorkOrders> {

  this.logger.log('Loading work orders.');

  const where = this.buildWhere(query, actor);

  const skip = (query.page - 1) * query.limit;


  const [total, rows] = await Promise.all([
    this.prisma.workOrder.count({ where }),
    this.prisma.workOrder.findMany({
      where,
      select: workOrderSelect,
      orderBy: { [query.sortBy]: query.sortOrder },
      skip,
      take: query.limit,
    }),
  ]);

  this.logger.log(`Work orders loaded: page=${query.page}, returned=${rows.length}, total=${total}.`);

  const now = new Date();

  const data = rows.map((row) => this.toView(row, now));


  return {
    data,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

  /** The overdue list, soonest deadline first. */
  async findOverdue(
    query: QueryWorkOrdersDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedWorkOrders> {
    const overdueQuery = Object.assign(new QueryWorkOrdersDto(), query, {
      dueWindow: 'overdue' as const,
      sortBy: 'deadline' as const,
      sortOrder: 'asc' as const,
    });

    return this.findAll(overdueQuery, actor);
  }

  /** A technician's own dashboard. Role is checked here, not only in the controller. */
  async findMyWorkOrders(
    query: QueryWorkOrdersDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedWorkOrders> {
    if (actor.role !== UserRole.TECHNICIAN) {
      throw new ForbiddenException(
        'Only a technician has a personal work order list',
      );
    }

    return this.findAll(query, actor);
  }

  async findOne(id: string, actor: AuthenticatedUser): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canViewWorkOrder(actor, row)) {
      throw new ForbiddenException('You are not allowed to access this work order');
    }

    return this.getViewOrThrow(id);
  }

  /** Descriptive fields only; status and assignment have their own routes. */
  async update(
    id: string,
    dto: UpdateWorkOrderDto,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canManageWorkOrder(actor, row)) {
      throw new ForbiddenException('You are not allowed to edit this work order');
    }

    if (isWorkOrderTerminal(row.status)) {
      throw new ConflictException(
        'A completed or cancelled work order cannot be edited',
      );
    }

    const data: Prisma.WorkOrderUncheckedUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.instructions !== undefined) data.instructions = dto.instructions;
    if (dto.priority !== undefined) data.priority = dto.priority;
    if (dto.scheduledStartDate !== undefined) {
      data.scheduledStartDate = new Date(dto.scheduledStartDate);
    }
    if (dto.deadline !== undefined) data.deadline = new Date(dto.deadline);

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('No changes were provided');
    }

    this.assertDeadlineAfterStart(
      dto.scheduledStartDate !== undefined
        ? new Date(dto.scheduledStartDate)
        : row.scheduledStartDate,
      dto.deadline !== undefined ? new Date(dto.deadline) : row.deadline,
    );

    const previousValues = workOrderAuditValues(row);

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.workOrder.update({
        where: { id: row.id },
        data,
        select: workOrderSelect,
      });

      // Diff against what the row actually became, so an update that set an
      // identical value is not reported as a change.
      const diff = diffAuditFields(previousValues, workOrderAuditValues(result));

      if (diff) {
        await tx.activityLog.create({
          data: this.audit.prepare({
            actor,
            action: ActivityAction.WORK_ORDER_UPDATED,
            entityType: ActivityEntityType.WORK_ORDER,
            entityId: row.id,
            buildingId: row.buildingId,
            description: `Updated work order "${result.title}"`,
            previousValues: diff.previousValues,
            newValues: diff.newValues,
            metadata: { changedFields: diff.changedFields },
          }),
        });
      }

      // A moved deadline is the field managers ask about separately, so it is
      // recorded under its own action in addition to the edit itself.
      if (diff?.changedFields.includes('deadline')) {
        await tx.activityLog.create({
          data: this.audit.prepare({
            actor,
            action: ActivityAction.WORK_ORDER_DEADLINE_CHANGED,
            entityType: ActivityEntityType.WORK_ORDER,
            entityId: row.id,
            buildingId: row.buildingId,
            description: `Changed the deadline of work order "${result.title}"`,
            previousValues: { deadline: row.deadline },
            newValues: { deadline: result.deadline },
          }),
        });
      }

      // The technician is never told about an edit that did not happen.
      await tx.outboxEvent.create({
        data: this.events.prepare({
          type: 'work-order.details-updated',
          payload: { workOrderId: row.id, changedFields: Object.keys(data) },
        }).data,
      });

      return result;
    });

    this.logger.log(`Work order ${updated.id} saved with status ${updated.status}.`);
    return this.toView(updated);
  }

  /** PENDING or ASSIGNED → ASSIGNED with a validated technician. */
  async assign(
    id: string,
    dto: AssignWorkOrderTechnicianDto,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canManageWorkOrder(actor, row)) {
      throw new ForbiddenException(
        'You are not allowed to assign a technician to this work order',
      );
    }

    if (isWorkOrderTerminal(row.status)) {
      throw new ConflictException(
        'A completed or cancelled work order cannot be assigned',
      );
    }

    if (
      row.status !== WorkOrderStatus.PENDING &&
      row.status !== WorkOrderStatus.ASSIGNED
    ) {
      throw new ConflictException(
        'Only a pending or assigned work order can be assigned; use reassign once the technician accepted it',
      );
    }

    return this.applyAssignment(row, dto.technicianId, actor);
  }

  /**
   * Moves an already assigned job (even a started one) to another technician:
   * the lifecycle restarts at ASSIGNED, because the new technician has not
   * accepted or started this job yet.
   */
  async reassign(
    id: string,
    dto: AssignWorkOrderTechnicianDto,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canManageWorkOrder(actor, row)) {
      throw new ForbiddenException(
        'You are not allowed to reassign this work order',
      );
    }

    if (isWorkOrderTerminal(row.status)) {
      throw new ConflictException(
        'A completed or cancelled work order cannot be reassigned',
      );
    }

    if (row.technicianId === null) {
      throw new ConflictException(
        'This work order has no technician yet; assign one instead',
      );
    }

    return this.applyAssignment(row, dto.technicianId, actor);
  }

  /**
   * The only generic transition left is accepting a job (ASSIGNED →
   * IN_PROGRESS). Pausing has its own route because it needs notes, resuming
   * has its own route because it restores the previous status, and review
   * states are set by a submission and its review.
   */
  async updateStatus(
    id: string,
    dto: UpdateWorkOrderStatusDto,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canChangeWorkOrderStatus(actor, row)) {
      throw new ForbiddenException(
        'You are not allowed to change this work order status',
      );
    }

    if (dto.status === WorkOrderStatus.ON_HOLD) {
      return this.hold(id, { notes: dto.reason ?? '' }, actor);
    }

    if (row.status === WorkOrderStatus.ON_HOLD) {
      return this.resume(id, actor);
    }

    if (row.status === dto.status) {
      return this.getViewOrThrow(row.id);
    }

    if (row.status !== WorkOrderStatus.ASSIGNED) {
      throw new ConflictException(
        `A work order cannot move from ${row.status} to ${dto.status}`
      );
    }

    if (!canTransitionWorkOrder(row.status, dto.status)) {
      throw new ConflictException(
        `A work order cannot move from ${row.status} to ${dto.status}`,
      );
    }

    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.workOrder.update({
        where: { id: row.id },
        data: {
          status: WorkOrderStatus.IN_PROGRESS,
          acceptedAt: row.acceptedAt ?? now,
          startedAt: row.startedAt ?? now,
        },
        select: workOrderSelect,
      });

      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.WORK_ORDER_ACCEPTED,
          entityType: ActivityEntityType.WORK_ORDER,
          entityId: row.id,
          buildingId: row.buildingId,
          description: `Accepted work order "${result.title}"`,
          previousValues: { status: row.status },
          newValues: { status: WorkOrderStatus.IN_PROGRESS },
          metadata: { from: row.status, to: WorkOrderStatus.IN_PROGRESS },
        }),
      });

      await tx.outboxEvent.create({
        data: this.events.prepare({
          type: 'work-order.started',
          payload: { workOrderId: row.id },
        }).data,
      });

      await this.syncRequestLifecycle(
        tx,
        {
          id: row.id,
          title: result.title,
          maintenanceRequestId: row.maintenanceRequestId,
        },
        actor,
        { status: WorkOrderStatus.IN_PROGRESS },
      );

      return result;
    });

    this.logger.log(`Work order ${updated.id} saved with status ${updated.status}.`);
    return this.toView(updated);
  }

  /** A facility manager pauses the job with mandatory notes. */
  async hold(
    id: string,
    dto: HoldWorkOrderDto,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canManageWorkOrder(actor, row)) {
      throw new ForbiddenException(
        'Only the facility manager responsible for this work order can put it on hold',
      );
    }

    if (row.status === WorkOrderStatus.ON_HOLD) {
      return this.getViewOrThrow(row.id);
    }

    if (isWorkOrderTerminal(row.status)) {
      throw new ConflictException(
        'A completed or cancelled work order cannot be put on hold',
      );
    }

    const notes = dto.notes.trim();

    if (notes.length < 5) {
      throw new BadRequestException(
        'Hold notes are required when a work order is put on hold',
      );
    }

    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.workOrder.update({
        where: { id: row.id },
        data: {
          status: WorkOrderStatus.ON_HOLD,
          holdReason: notes,
          heldById: actor.id,
          heldAt: now,
          resumeStatus: row.status,
        },
        select: workOrderSelect,
      });

      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.WORK_ORDER_ON_HOLD,
          entityType: ActivityEntityType.WORK_ORDER,
          entityId: row.id,
          buildingId: row.buildingId,
          description: `Put work order "${result.title}" on hold`,
          previousValues: { status: row.status },
          newValues: { status: WorkOrderStatus.ON_HOLD },
          metadata: { from: row.status, notes },
        }),
      });

      await tx.outboxEvent.create({
        data: this.events.prepare({
          type: 'work-order.on-hold',
          payload: { workOrderId: row.id, reason: notes },
        }).data,
      });

      await this.syncRequestLifecycle(
        tx,
        {
          id: row.id,
          title: result.title,
          maintenanceRequestId: row.maintenanceRequestId,
        },
        actor,
        { status: WorkOrderStatus.ON_HOLD },
      );

      return result;
    });

    this.logger.log(`Work order ${updated.id} saved with status ${updated.status}.`);
    return this.toView(updated);
  }

  /** Resuming restores the status the job had before it was paused. */
  async resume(id: string, actor: AuthenticatedUser): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canManageWorkOrder(actor, row)) {
      throw new ForbiddenException(
        'Only the facility manager responsible for this work order can resume it',
      );
    }

    if (row.status !== WorkOrderStatus.ON_HOLD) {
      throw new ConflictException('This work order is not on hold');
    }

    const nextStatus =
      row.resumeStatus && row.resumeStatus !== WorkOrderStatus.ON_HOLD
        ? row.resumeStatus
        : WorkOrderStatus.IN_PROGRESS;

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.workOrder.update({
        where: { id: row.id },
        data: {
          status: nextStatus,
          holdReason: null,
          heldById: null,
          heldAt: null,
          resumeStatus: null,
        },
        select: workOrderSelect,
      });

      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.WORK_ORDER_RESUMED,
          entityType: ActivityEntityType.WORK_ORDER,
          entityId: row.id,
          buildingId: row.buildingId,
          description: `Resumed work order "${result.title}"`,
          previousValues: { status: row.status },
          newValues: { status: nextStatus },
          metadata: { from: row.status, to: nextStatus },
        }),
      });

      await tx.outboxEvent.create({
        data: this.events.prepare({
          type: 'work-order.resumed',
          payload: { workOrderId: row.id },
        }).data,
      });

      await this.syncRequestLifecycle(
        tx,
        {
          id: row.id,
          title: result.title,
          maintenanceRequestId: row.maintenanceRequestId,
        },
        actor,
        { status: nextStatus },
      );

      return result;
    });

    this.logger.log(`Work order ${updated.id} saved with status ${updated.status}.`);
    return this.toView(updated);
  }

  /**
   * The technician submits completion evidence. The job waits for a manager
   * decision; only the manager's approval can complete it. Every submission is
   * kept, so a second round does not overwrite the first.
   */
  async submit(
    id: string,
    dto: SubmitWorkOrderDto,
    files: readonly UploadedImageFile[] | undefined,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);

    if (
      actor.role !== UserRole.TECHNICIAN ||
      row.technicianId !== actor.id
    ) {
      throw new ForbiddenException(
        'Only the technician assigned to this work order can submit it',
      );
    }

    if (row.status !== WorkOrderStatus.IN_PROGRESS) {
      throw new ConflictException(
        'Only a work order that is in progress can be submitted for review',
      );
    }

    if (!canTransitionWorkOrder(row.status, WorkOrderStatus.WAITING_FOR_REVIEW)) {
      throw new ConflictException(
        'The lifecycle does not allow a submission at this status',
      );
    }

    const validated = assertUploadedImages(files);
    const submissionId = randomUUID();
    const savedKeys: string[] = [];

    try {
      const images: Prisma.WorkOrderSubmissionImageCreateWithoutSubmissionInput[] = [];

      for (const file of validated) {
        const imageId = randomUUID();
        const saved = await this.storage.save({
          data: file.data,
          extension: file.extension,
        });
        savedKeys.push(saved.key);

        images.push({
          id: imageId,
          storageKey: saved.key,
          imageUrl: `/work-orders/${row.id}/submissions/${submissionId}/images/${imageId}/content`,
          originalFilename: file.originalFilename,
          mimeType: file.mimeType,
          fileSize: saved.size,
        });
      }

      const updated = await this.prisma.$transaction(async (tx) => {
        await tx.workOrderSubmission.create({
          data: {
            id: submissionId,
            workOrderId: row.id,
            authorId: actor.id,
            title: dto.title,
            description: dto.description,
            images: { createMany: { data: images } },
          },
        });

        const result = await tx.workOrder.update({
          where: { id: row.id },
          data: { status: WorkOrderStatus.WAITING_FOR_REVIEW },
          select: workOrderSelect,
        });

        await tx.activityLog.create({
          data: this.audit.prepare({
            actor,
            action: ActivityAction.WORK_ORDER_SUBMITTED,
            entityType: ActivityEntityType.WORK_ORDER,
            entityId: row.id,
            buildingId: row.buildingId,
            description: `Submitted work order "${result.title}" for review`,
            previousValues: { status: row.status },
            newValues: { status: WorkOrderStatus.WAITING_FOR_REVIEW },
            metadata: { submissionId },
          }),
        });

        await tx.outboxEvent.create({
          data: this.events.prepare({
            type: 'work-order.submitted',
            payload: { workOrderId: row.id, submissionId },
          }).data,
        });

        return result;
      });

      this.logger.log(`Work order ${updated.id} saved with status ${updated.status}.`);
      return this.toView(updated);
    } catch (error) {
      await Promise.all(
        savedKeys.map((key) => this.storage.remove(key).catch(() => undefined)),
      );
      throw error;
    }
  }

  /** Every submission of a job, oldest first, with its review decisions. */
  async listSubmissions(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderSubmissionView[]> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canViewWorkOrder(actor, row)) {
      throw new ForbiddenException(
        'You are not allowed to access this work order',
      );
    }

    return this.prisma.workOrderSubmission.findMany({
      where: { workOrderId: id },
      select: workOrderSubmissionSelect,
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * The facility manager decides. Approval completes the job and stores the
   * notes; a request for changes sends it back to the technician with the
   * reasons and a notification.
   */
  async review(
    id: string,
    dto: ReviewWorkOrderDto,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canManageWorkOrder(actor, row)) {
      throw new ForbiddenException(
        'Only the facility manager responsible for this work order can review it',
      );
    }

    if (row.status !== WorkOrderStatus.WAITING_FOR_REVIEW) {
      throw new ConflictException(
        'Only a work order waiting for review can be reviewed',
      );
    }

    const submission = await this.prisma.workOrderSubmission.findFirst({
      where: { workOrderId: row.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });

    if (!submission) {
      throw new ConflictException('This work order has no submission to review');
    }

    const approved = dto.decision === WorkOrderReviewDecision.APPROVED;
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.workOrder.update({
        where: { id: row.id },
        data: approved
          ? {
              status: WorkOrderStatus.COMPLETED,
              completionNotes: dto.notes,
              reviewNotes: dto.notes,
              reviewedAt: now,
              completedAt: now,
            }
          : {
              status: WorkOrderStatus.IN_PROGRESS,
              reviewNotes: dto.notes,
              reviewedAt: now,
            },
        select: workOrderSelect,
      });

      await tx.workOrderReview.create({
        data: {
          workOrderId: row.id,
          submissionId: submission.id,
          reviewerId: actor.id,
          decision: dto.decision,
          notes: dto.notes,
        },
      });

      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: approved
            ? ActivityAction.WORK_ORDER_REVIEW_APPROVED
            : ActivityAction.WORK_ORDER_CHANGES_REQUESTED,
          entityType: ActivityEntityType.WORK_ORDER,
          entityId: row.id,
          buildingId: row.buildingId,
          description: approved
            ? `Approved work order "${result.title}"`
            : `Requested improvements on work order "${result.title}"`,
          previousValues: { status: row.status },
          newValues: { status: result.status },
          metadata: { submissionId: submission.id, notes: dto.notes },
        }),
      });

      await tx.outboxEvent.create({
        data: this.events.prepare({
          type: approved
            ? 'work-order.completed'
            : 'work-order.changes-requested',
          payload: approved
            ? { workOrderId: row.id }
            : { workOrderId: row.id, reason: dto.notes },
        }).data,
      });

      if (approved) {
        await this.syncRequestLifecycle(
          tx,
          {
            id: row.id,
            title: result.title,
            maintenanceRequestId: row.maintenanceRequestId,
          },
          actor,
          { status: WorkOrderStatus.COMPLETED },
        );
      } else {
        await this.syncRequestLifecycle(
          tx,
          {
            id: row.id,
            title: result.title,
            maintenanceRequestId: row.maintenanceRequestId,
          },
          actor,
          { status: WorkOrderStatus.IN_PROGRESS },
        );
      }

      return result;
    });

    this.logger.log(`Work order ${updated.id} saved with status ${updated.status}.`);
    return this.toView(updated);
  }

  /** The binary of one evidence image, authorised through the work order. */
  async openSubmissionImage(
    id: string,
    submissionId: string,
    imageId: string,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderImageContent> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canViewWorkOrder(actor, row)) {
      throw new ForbiddenException(
        'You are not allowed to access this work order',
      );
    }

    const image = await this.prisma.workOrderSubmissionImage.findFirst({
      where: { id: imageId, submissionId, submission: { workOrderId: id } },
      select: { storageKey: true, mimeType: true, originalFilename: true },
    });

    if (!image) {
      throw new NotFoundException('Image not found');
    }

    const content = await this.storage.open(image.storageKey);

    if (!content) {
      throw new NotFoundException('The image content is no longer available');
    }

    return {
      stream: content.stream,
      size: content.size,
      mimeType: image.mimeType,
      filename: image.originalFilename,
    };
  }

  async cancel(
    id: string,
    dto: CancelWorkOrderDto,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canManageWorkOrder(actor, row)) {
      throw new ForbiddenException('You are not allowed to cancel this work order');
    }

    if (isWorkOrderTerminal(row.status)) {
      throw new ConflictException(
        'A completed or cancelled work order cannot be cancelled',
      );
    }

    const updateOperation = this.prisma.workOrder.update({
      where: { id: row.id },
      data: {
        status: WorkOrderStatus.CANCELLED,
        cancellationReason: dto.reason,
      },
      select: workOrderSelect,
    });

    // The technician needs to know why the job they may already have started
    // is no longer theirs to do.
    const [updated] = await this.prisma.$transaction([
      updateOperation,
      this.prisma.outboxEvent.create({
        data: this.events.prepare({
          type: 'work-order.cancelled',
          payload: { workOrderId: row.id, reason: dto.reason },
        }).data,
      }),
      this.prisma.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.WORK_ORDER_CANCELLED,
          entityType: ActivityEntityType.WORK_ORDER,
          entityId: row.id,
          buildingId: row.buildingId,
          description: `Cancelled work order "${row.title}"`,
          previousValues: { status: row.status },
          newValues: { status: WorkOrderStatus.CANCELLED },
          metadata: { reason: dto.reason },
        }),
      }),
    ]);

    this.logger.log(`Work order ${updated.id} saved with status ${updated.status}.`);
    return this.toView(updated);
  }

  /** Technicians of the caller's buildings, with their active and overdue load. */
  async technicianWorkload(
    query: QueryWorkOrdersDto,
    actor: AuthenticatedUser,
  ): Promise<TechnicianWorkloadEntry[]> {
    if (!canViewTechnicianWorkload(actor)) {
      throw new ForbiddenException(
        'You are not allowed to view technician workload',
      );
    }

    const buildingIds = this.workloadBuildingIds(actor, query.buildingId);

    const technicians = await this.prisma.user.findMany({
      where: {
        role: UserRole.TECHNICIAN,
        status: UserStatus.ACTIVE,
        deletedAt: null,
        ...(buildingIds ? { buildingId: { in: buildingIds } } : {}),
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        buildingId: true,
      },
      // The endpoint advertises page/limit, so the slice has to be applied
      // here rather than returning every technician of the scope.
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });

    if (technicians.length === 0) {
      return [];
    }

    const technicianIds = technicians.map((technician) => technician.id);
    const activeStatuses = [...ACTIVE_WORK_ORDER_STATUSES];
    const now = new Date();

    const [activeCounts, overdueCounts] = await Promise.all([
      this.prisma.workOrder.groupBy({
        by: ['technicianId'],
        where: {
          technicianId: { in: technicianIds },
          status: { in: activeStatuses },
        },
        _count: { _all: true },
      }),
      this.prisma.workOrder.groupBy({
        by: ['technicianId'],
        where: {
          technicianId: { in: technicianIds },
          status: { in: activeStatuses },
          deadline: { lt: now },
        },
        _count: { _all: true },
      }),
    ]);

    const activeByTechnician = new Map(
      activeCounts.map((row) => [row.technicianId, row._count._all]),
    );
    const overdueByTechnician = new Map(
      overdueCounts.map((row) => [row.technicianId, row._count._all]),
    );

    return technicians.map((technician) => ({
      technicianId: technician.id,
      firstName: technician.firstName,
      lastName: technician.lastName,
      email: technician.email,
      buildingId: technician.buildingId,
      activeWorkOrders: activeByTechnician.get(technician.id) ?? 0,
      overdueWorkOrders: overdueByTechnician.get(technician.id) ?? 0,
    }));
  }

  /**
   * Evidence photos for a job. The binary is written first and the metadata
   * second, with a rollback of the binaries if the insert fails.
   */
  async addImages(
    id: string,
    files: readonly UploadedImageFile[] | undefined,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderImageMeta[]> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canUploadWorkOrderImages(actor, row)) {
      throw new ForbiddenException(
        'You are not allowed to attach images to this work order',
      );
    }

    const validated = assertUploadedImages(files);
    const savedKeys: string[] = [];
    const imageIds: string[] = [];

    try {
      const rows: Prisma.WorkOrderImageCreateManyInput[] = [];

      for (const file of validated) {
        const imageId = randomUUID();
        const saved = await this.storage.save({
          data: file.data,
          extension: file.extension,
        });
        savedKeys.push(saved.key);
        imageIds.push(imageId);

        rows.push({
          id: imageId,
          workOrderId: row.id,
          storageKey: saved.key,
          imageUrl: this.imageUrlFor(row.id, imageId),
          originalFilename: file.originalFilename,
          mimeType: file.mimeType,
          fileSize: saved.size,
        });
      }

      await this.prisma.workOrderImage.createMany({ data: rows });

      return await this.prisma.workOrderImage.findMany({
        where: { id: { in: imageIds } },
        select: workOrderImageSelect,
        orderBy: { createdAt: 'asc' },
      });
    } catch (error) {
      await Promise.all(
        savedKeys.map((key) => this.storage.remove(key).catch(() => undefined)),
      );
      throw error;
    }
  }

  async listImages(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderImageMeta[]> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canViewWorkOrder(actor, row)) {
      throw new ForbiddenException(
        'You are not allowed to access this work order',
      );
    }

    return this.prisma.workOrderImage.findMany({
      where: { workOrderId: id },
      select: workOrderImageSelect,
      orderBy: { createdAt: 'asc' },
    });
  }

  async openImage(
    id: string,
    imageId: string,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderImageContent> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canViewWorkOrder(actor, row)) {
      throw new ForbiddenException(
        'You are not allowed to access this work order',
      );
    }

    const image = await this.prisma.workOrderImage.findFirst({
      where: { id: imageId, workOrderId: id },
      select: { storageKey: true, mimeType: true, originalFilename: true },
    });

    if (!image) {
      throw new NotFoundException('Image not found');
    }

    const content = await this.storage.open(image.storageKey);

    if (!content) {
      throw new NotFoundException('The image content is no longer available');
    }

    return {
      stream: content.stream,
      size: content.size,
      mimeType: image.mimeType,
      filename: image.originalFilename,
    };
  }

  /** Public (still authorised) path stored next to the image metadata. */
  private imageUrlFor(workOrderId: string, imageId: string): string {
    return `/work-orders/${workOrderId}/images/${imageId}/content`;
  }

  /**
   * The deliberate sync between the two lifecycles.
   *
   * The work order and the maintenance request remain separate entities with
   * their own rows, statuses and audit trails. This copies only the facts that
   * are the same for both: who is doing the job, and whether it is under way,
   * paused or finished. A request that cannot legally take the mirrored status
   * is left alone rather than forcing an invalid transition.
   */
  private async syncRequestLifecycle(
    tx: Prisma.TransactionClient,
    workOrder: { id: string; title: string; maintenanceRequestId: string },
    actor: AuthenticatedUser,
    change: { technicianId?: string; status?: WorkOrderStatus },
  ): Promise<void> {
    const request = await tx.maintenanceRequest.findUnique({
      where: { id: workOrder.maintenanceRequestId },
      select: {
        id: true,
        title: true,
        status: true,
        buildingId: true,
        assignedTechnicianId: true,
      },
    });

    if (!request) {
      return;
    }

    if (
      change.technicianId &&
      request.assignedTechnicianId !== change.technicianId
    ) {
      await tx.maintenanceRequest.update({
        where: { id: request.id },
        data: { assignedTechnicianId: change.technicianId },
      });

      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.MAINTENANCE_REQUEST_ASSIGNED,
          entityType: ActivityEntityType.MAINTENANCE_REQUEST,
          entityId: request.id,
          buildingId: request.buildingId,
          description: `Assigned the technician of maintenance request "${request.title}" from work order "${workOrder.title}"`,
          previousValues: { assignedTechnicianId: request.assignedTechnicianId },
          newValues: { assignedTechnicianId: change.technicianId },
          metadata: { source: 'work-order-sync', workOrderId: workOrder.id },
        }),
      });
    }

    if (!change.status) {
      return;
    }

    const nextStatus = this.requestStatusFor(change.status);

    if (
      !nextStatus ||
      request.status === nextStatus ||
      request.status === MaintenanceStatus.CLOSED ||
      !canTransitionMaintenanceStatus(request.status, nextStatus)
    ) {
      return;
    }

    await tx.maintenanceRequest.update({
      where: { id: request.id },
      data: { status: nextStatus },
    });

    await tx.activityLog.create({
      data: this.audit.prepare({
        actor,
        action:
          nextStatus === MaintenanceStatus.RESOLVED
            ? ActivityAction.MAINTENANCE_REQUEST_RESOLVED
            : ActivityAction.MAINTENANCE_REQUEST_STATUS_CHANGED,
        entityType: ActivityEntityType.MAINTENANCE_REQUEST,
        entityId: request.id,
        buildingId: request.buildingId,
        description: `Moved maintenance request "${request.title}" from ${request.status} to ${nextStatus} with work order "${workOrder.title}"`,
        previousValues: { status: request.status },
        newValues: { status: nextStatus },
        metadata: {
          source: 'work-order-sync',
          workOrderId: workOrder.id,
          from: request.status,
          to: nextStatus,
        },
      }),
    });

    await tx.outboxEvent.create({
      data: this.events.prepare({
        type: 'maintenance-request.status-changed',
        payload: {
          requestId: request.id,
          from: request.status,
          to: nextStatus,
        },
      }).data,
    });
  }

  /** The request status a work order status mirrors, if any. */
  private requestStatusFor(status: WorkOrderStatus): MaintenanceStatus | null {
    switch (status) {
      case WorkOrderStatus.IN_PROGRESS:
        return MaintenanceStatus.IN_PROGRESS;
      case WorkOrderStatus.ON_HOLD:
        return MaintenanceStatus.ON_HOLD;
      case WorkOrderStatus.COMPLETED:
        return MaintenanceStatus.RESOLVED;
      default:
        return null;
    }
  }

  private async applyAssignment(
    row: WorkOrderAuditRow,
    technicianId: string,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    // Re-selecting the same technician is a no-op: it must not wipe progress.
    if (row.technicianId === technicianId) {
      return this.getViewOrThrow(row.id);
    }

    const technician = await this.assertAssignableTechnician(
      technicianId,
      row.buildingId,
    );

    // A job that had no technician was assigned; one that had a different
    // technician was reassigned. The two read differently to the person
    // receiving them, and to whoever reviews the trail later.
    const wasUnassigned = row.technicianId === null;

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.workOrder.update({
        where: { id: row.id },
        data: {
          technicianId: technician.id,
          status: WorkOrderStatus.ASSIGNED,
          // A new technician starts from scratch.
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
        },
        select: workOrderSelect,
      });

      await tx.outboxEvent.create({
        data: this.events.prepare({
          type: wasUnassigned
            ? 'work-order.assigned'
            : 'work-order.reassigned',
          payload: { workOrderId: row.id },
        }).data,
      });

      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: wasUnassigned
            ? ActivityAction.WORK_ORDER_TECHNICIAN_ASSIGNED
            : ActivityAction.WORK_ORDER_TECHNICIAN_REASSIGNED,
          entityType: ActivityEntityType.WORK_ORDER,
          entityId: row.id,
          buildingId: row.buildingId,
          description: wasUnassigned
            ? `Assigned a technician to work order "${row.title}"`
            : `Reassigned work order "${row.title}" to another technician`,
          previousValues: { technicianId: row.technicianId },
          newValues: { technicianId: technician.id },
        }),
      });

      // The request names the same technician as the job that is actually being
      // executed, while keeping its own status history.
      await this.syncRequestLifecycle(
        tx,
        {
          id: row.id,
          title: row.title,
          maintenanceRequestId: row.maintenanceRequestId,
        },
        actor,
        { technicianId: technician.id },
      );

      return result;
    });

    this.logger.log(`Work order ${updated.id} saved with status ${updated.status}.`);
    return this.toView(updated);
  }

  /** The id is client input, so it is checked against the account table. */
  private async assertAssignableTechnician(
    technicianId: string,
    buildingId: string,
  ): Promise<{ id: string }> {
    const technician = await this.prisma.user.findFirst({
      where: {
        id: technicianId,
        role: UserRole.TECHNICIAN,
        status: UserStatus.ACTIVE,
        deletedAt: null,
      },
      select: { id: true, buildingId: true },
    });

    if (!technician) {
      throw new BadRequestException(
        'The technician account does not exist or is not active',
      );
    }

    if (technician.buildingId !== buildingId) {
      throw new BadRequestException(
        'The technician does not work in this building',
      );
    }

    return { id: technician.id };
  }

  private parseDate(value: string | undefined): Date | null {
    return value ? new Date(value) : null;
  }

  private assertDeadlineAfterStart(
    scheduledStartDate: Date | null,
    deadline: Date | null,
  ): void {
    if (
      scheduledStartDate &&
      deadline &&
      deadline.getTime() <= scheduledStartDate.getTime()
    ) {
      throw new BadRequestException(
        'deadline must be after scheduledStartDate',
      );
    }
  }

  private buildWhere(
    query: QueryWorkOrdersDto,
    actor: AuthenticatedUser,
  ): Prisma.WorkOrderWhereInput {
    const conditions: Prisma.WorkOrderWhereInput[] = [
      this.scopeFor(actor, query.buildingId),
    ];

    if (query.status) conditions.push({ status: query.status });
    if (query.priority) conditions.push({ priority: query.priority });
    if (query.technicianId) {
      conditions.push({ technicianId: query.technicianId });
    }
    if (query.maintenanceRequestId) {
      conditions.push({ maintenanceRequestId: query.maintenanceRequestId });
    }

    const now = new Date();
    const activeStatuses = [...ACTIVE_WORK_ORDER_STATUSES];

    switch (query.dueWindow) {
      case 'overdue':
        conditions.push(
          { deadline: { lt: now } },
          { status: { in: activeStatuses } },
        );
        break;
      case 'today':
        conditions.push(
          { deadline: { gte: startOfUtcDay(now), lte: endOfUtcDay(now) } },
          { status: { in: activeStatuses } },
        );
        break;
      case 'upcoming':
        conditions.push(
          { deadline: { gt: endOfUtcDay(now) } },
          { status: { in: activeStatuses } },
        );
        break;
      case 'completed':
        conditions.push({ status: WorkOrderStatus.COMPLETED });
        break;
      default:
        break;
    }

    return { AND: conditions };
  }

  /**
   * Row visibility by role, pushed into the query itself: a role check alone
   * would let any technician read the whole building.
   */
  private scopeFor(
    actor: AuthenticatedUser,
    requestedBuildingId?: string,
  ): Prisma.WorkOrderWhereInput {
    if (isOrganisationWide(actor)) {
      return requestedBuildingId ? { buildingId: requestedBuildingId } : {};
    }

    switch (actor.role) {
      case UserRole.FACILITY_MANAGER: {
        const managed = buildingsManagedBy(actor);

        if (requestedBuildingId && !managed.includes(requestedBuildingId)) {
          throw new ForbiddenException(
            'You cannot list work orders for this building',
          );
        }

        return { buildingId: { in: managed } };
      }
      case UserRole.TECHNICIAN:
        if (requestedBuildingId) {
          throw new ForbiddenException(
            'Technicians list the work orders assigned to them, not a building',
          );
        }
        return { technicianId: actor.id };
      case UserRole.REQUESTER:
        if (requestedBuildingId && requestedBuildingId !== actor.buildingId) {
          throw new ForbiddenException(
            'You cannot list work orders for this building',
          );
        }
        // A requester follows the work done for the requests they filed.
        return { maintenanceRequest: { createdById: actor.id } };
      default:
        throw new ForbiddenException('Your role cannot list work orders');
    }
  }

  private workloadBuildingIds(
    actor: AuthenticatedUser,
    requestedBuildingId?: string,
  ): string[] | undefined {
    if (isOrganisationWide(actor)) {
      return requestedBuildingId ? [requestedBuildingId] : undefined;
    }

    const managed = buildingsManagedBy(actor);

    if (requestedBuildingId && !managed.includes(requestedBuildingId)) {
      throw new ForbiddenException(
        'You cannot view technicians for this building',
      );
    }

    return requestedBuildingId ? [requestedBuildingId] : managed;
  }

  private async getAccessRowOrThrow(id: string): Promise<WorkOrderAuditRow> {
    const row = await this.prisma.workOrder.findUnique({
      where: { id },
      select: workOrderAuditSelect,
    });

    if (!row) {
      throw new NotFoundException('Work order not found');
    }

    return row;
  }

  private async getViewOrThrow(id: string): Promise<WorkOrderView> {
    const row = await this.prisma.workOrder.findUnique({
      where: { id },
      select: workOrderSelect,
    });

    if (!row) {
      throw new NotFoundException('Work order not found');
    }

    return this.toView(row);
  }

  async requestHold(
    id: string,
    reason: string,
    actor: AuthenticatedUser,
  ): Promise<{ id: string; status: string }> {
    const row = await this.getAccessRowOrThrow(id);

    if (!canViewWorkOrder(actor, row)) {
      throw new ForbiddenException('You may not access this work order');
    }

    if (actor.role === UserRole.TECHNICIAN && row.technicianId !== actor.id) {
      throw new ForbiddenException('Only the assigned technician can request a hold');
    }

    if (isWorkOrderTerminal(row.status)) {
      throw new ConflictException('A completed or cancelled work order cannot be put on hold');
    }

    if (row.status === WorkOrderStatus.ON_HOLD) {
      throw new ConflictException('This work order is already on hold');
    }

    const clean = reason.trim();
    if (clean.length < 5) {
      throw new BadRequestException('A hold reason of at least 5 characters is required');
    }

    const hr = await this.prisma.workOrderHoldRequest.create({
      data: {
        workOrderId: row.id,
        requestedById: actor.id,
        reason: clean,
        status: 'PENDING' as never,
      },
    });

    await this.prisma.activityLog.create({
      data: this.audit.prepare({
        actor,
        action: ActivityAction.WORK_ORDER_ON_HOLD,
        entityType: ActivityEntityType.WORK_ORDER,
        entityId: row.id,
        buildingId: row.buildingId,
        description: `Requested a hold for work order "${row.title}"`,
        previousValues: { status: row.status },
        newValues: { holdRequest: 'PENDING' },
        metadata: { reason: clean },
      }),
    });

    return { id: hr.id, status: 'PENDING' };
  }

  async listHoldRequests(id: string, actor: AuthenticatedUser) {
    const row = await this.getAccessRowOrThrow(id);
    if (!canViewWorkOrder(actor, row)) {
      throw new ForbiddenException('You may not access this work order');
    }
    return this.prisma.workOrderHoldRequest.findMany({
      where: { workOrderId: id },
      orderBy: { createdAt: 'asc' },
    });
  }

  async approveHoldRequest(
    id: string,
    requestId: string,
    notes: string | undefined,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderView> {
    const row = await this.getAccessRowOrThrow(id);
    if (!canManageWorkOrder(actor, row)) {
      throw new ForbiddenException('Only the facility manager can approve a hold request');
    }
    const hr = await this.prisma.workOrderHoldRequest.findUnique({ where: { id: requestId } });
    if (!hr || hr.workOrderId !== id) {
      throw new NotFoundException('Hold request not found');
    }
    if (hr.status !== 'PENDING') {
      throw new ConflictException('This hold request is no longer pending');
    }

    const cleanNotes = (notes ?? '').trim() || hr.reason;
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.workOrderHoldRequest.update({
        where: { id: requestId },
        data: {
          status: 'APPROVED' as never,
          decidedById: actor.id,
          decisionNotes: cleanNotes,
          decidedAt: now,
        },
      });

      const result = await tx.workOrder.update({
        where: { id: row.id },
        data: {
          status: WorkOrderStatus.ON_HOLD,
          holdReason: hr.reason,
          heldById: actor.id,
          heldAt: now,
          resumeStatus: row.status,
        },
        select: workOrderSelect,
      });

      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.WORK_ORDER_ON_HOLD,
          entityType: ActivityEntityType.WORK_ORDER,
          entityId: row.id,
          buildingId: row.buildingId,
          description: `Approved a hold request for work order "${result.title}"`,
          previousValues: { status: row.status },
          newValues: { status: WorkOrderStatus.ON_HOLD },
          metadata: { reason: hr.reason, notes: cleanNotes },
        }),
      });

      await tx.outboxEvent.create({
        data: this.events.prepare({
          type: 'work-order.on-hold',
          payload: { workOrderId: row.id, reason: hr.reason },
        }).data,
      });

      return result;
    });

    this.logger.log(`Work order ${updated.id} saved with status ${updated.status}.`);
    return this.toView(updated);
  }

  async rejectHoldRequest(
    id: string,
    requestId: string,
    notes: string,
    actor: AuthenticatedUser,
  ): Promise<{ id: string; status: string }> {
    const row = await this.getAccessRowOrThrow(id);
    if (!canManageWorkOrder(actor, row)) {
      throw new ForbiddenException('Only the facility manager can reject a hold request');
    }
    const hr = await this.prisma.workOrderHoldRequest.findUnique({ where: { id: requestId } });
    if (!hr || hr.workOrderId !== id) {
      throw new NotFoundException('Hold request not found');
    }
    if (hr.status !== 'PENDING') {
      throw new ConflictException('This hold request is no longer pending');
    }
    const clean = (notes ?? '').trim();
    if (clean.length < 5) {
      throw new BadRequestException('Rejection notes are required');
    }
    await this.prisma.workOrderHoldRequest.update({
      where: { id: requestId },
      data: {
        status: 'REJECTED' as never,
        decidedById: actor.id,
        decisionNotes: clean,
        decidedAt: new Date(),
      },
    });
    await this.prisma.activityLog.create({
      data: this.audit.prepare({
        actor,
        action: ActivityAction.WORK_ORDER_ON_HOLD,
        entityType: ActivityEntityType.WORK_ORDER,
        entityId: row.id,
        buildingId: row.buildingId,
        description: `Rejected a hold request for work order "${row.title}"`,
        previousValues: {},
        newValues: { holdRequest: 'REJECTED' },
        metadata: { reason: hr.reason, notes: clean },
      }),
    });
    return { id: requestId, status: 'REJECTED' };
  }

  /** Adds the derived overdue flag; the flag itself is never persisted. */
  private toView(
    row: WorkOrderDetail,
    now: Date = new Date(),
  ): WorkOrderView {
    return { ...row, isOverdue: isWorkOrderOverdue(row, now) };
  }
}
