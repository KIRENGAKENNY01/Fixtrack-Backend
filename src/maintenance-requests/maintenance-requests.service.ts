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
import { maintenanceRequestAuditValues } from '../activity-logs/audit-snapshots.js';
import { ActivityAction } from '../common/enums/activity-action.enum.js';
import { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import { MaintenancePriority } from '../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../common/enums/maintenance-status.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import { UserStatus } from '../common/enums/user-status.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { buildingsManagedBy } from '../common/policies/building-scope.js';
import {
  actorBuildingId,
  canAccessBuilding,
  canAssignTechnician,
  canChangeMaintenanceStatus,
  canCommentOnMaintenanceRequest,
  canCreateMaintenanceRequest,
  canTransitionMaintenanceStatus,
  canUpdateMaintenanceRequestDetails,
  canUploadMaintenanceImages,
  canViewMaintenanceRequest,
  isOrganisationWide,
} from '../common/policies/maintenance-request-policy.js';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../common/storage/storage.interface.js';
import { DomainEventsService } from '../notifications/domain/domain-events.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AssignTechnicianDto } from './dto/assign-technician.dto.js';
import type { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto.js';
import type { CreateRequestCommentDto } from './dto/create-request-comment.dto.js';
import type { QueryMaintenanceRequestsDto } from './dto/query-maintenance-requests.dto.js';
import type { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto.js';
import type { UpdateMaintenanceStatusDto } from './dto/update-maintenance-status.dto.js';
import { assertUploadedImages, type UploadedImageFile } from './maintenance-images.util.js';
import {
  maintenanceImageSelect,
  maintenanceRequestSelect,
  requestAuditSelect,
  requestCommentSelect,
  type MaintenanceImageMeta,
  type MaintenanceRequestDetail,
  type RequestAuditRow,
  type RequestCommentView,
} from './maintenance-request-select.js';

export interface PaginatedMaintenanceRequests {
  data: MaintenanceRequestDetail[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface MaintenanceImageContent {
  stream: Readable;
  size: number;
  mimeType: string;
  filename: string;
}

@Injectable()
export class MaintenanceRequestsService {
  private readonly logger = new Logger(MaintenanceRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventsService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    private readonly audit: AuditLogService,
  ) {}

  /**
   * The creator always comes from the token, never from the body; the building
   * is either the actor's own or one they are explicitly allowed to use.
   */
  async create(
    dto: CreateMaintenanceRequestDto,
    actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestDetail> {
    this.logger.log('Creating maintenance request.');
    if (!canCreateMaintenanceRequest(actor)) {
      throw new ForbiddenException('Your role cannot submit maintenance requests');
    }

    const buildingId = await this.resolveBuildingForCreate(dto.buildingId, actor);
    // The id is generated here so the acknowledgement event can reference the
    // row in the same transaction that inserts it.
    const requestId = randomUUID();

    const [created] = await this.prisma.$transaction([
      this.prisma.maintenanceRequest.create({
        data: {
          id: requestId,
          title: dto.title,
          description: dto.description,
          category: dto.category,
          priority: dto.priority ?? MaintenancePriority.MEDIUM,
          status: MaintenanceStatus.OPEN,
          createdById: actor.id,
          buildingId,
        },
        select: maintenanceRequestSelect,
      }),
      this.prisma.outboxEvent.create({
        data: this.events.prepare({
          type: 'maintenance-request.created',
          payload: { requestId },
        }).data,
      }),
      // Same commit as the request: a request can never exist unlogged.
      this.prisma.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.MAINTENANCE_REQUEST_CREATED,
          entityType: ActivityEntityType.MAINTENANCE_REQUEST,
          entityId: requestId,
          buildingId,
          description: `Reported maintenance request "${dto.title}"`,
          newValues: maintenanceRequestAuditValues({
            title: dto.title,
            description: dto.description,
            category: dto.category,
            priority: dto.priority ?? MaintenancePriority.MEDIUM,
            status: MaintenanceStatus.OPEN,
            assignedTechnicianId: null,
            buildingId,
          }),
        }),
      }),
    ]);

    this.logger.log(`Maintenance request ${created.id} created.`);
    return created;
  }

  async findAll(
    query: QueryMaintenanceRequestsDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedMaintenanceRequests> {
    const where = this.buildWhere(query, actor);
    const skip = (query.page - 1) * query.limit;

    const [total, data] = await Promise.all([
      this.prisma.maintenanceRequest.count({ where }),
      this.prisma.maintenanceRequest.findMany({
        where,
        select: maintenanceRequestSelect,
        orderBy: { [query.sortBy]: query.sortOrder },
        skip,
        take: query.limit,
      }),
    ]);

    this.logger.log(`Maintenance requests loaded: page=${query.page}, returned=${data.length}, total=${total}.`);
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

  async findOne(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestDetail> {
    const request = await this.getDetailOrThrow(id);

    if (!canViewMaintenanceRequest(actor, request)) {
      throw new ForbiddenException(
        'You are not allowed to access this maintenance request',
      );
    }

    return request;
  }

  /** Only the descriptive fields: status and assignment have their own routes. */
  async update(
    id: string,
    dto: UpdateMaintenanceRequestDto,
    actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestDetail> {
    const request = await this.getAccessRowOrThrow(id);

    if (!canUpdateMaintenanceRequestDetails(actor, request)) {
      throw new ForbiddenException(
        'You are not allowed to update this maintenance request',
      );
    }

    // "No technician has started" is checked against the work orders as well as
    // the status: a request can still read OPEN while its job is under way, and
    // the requester must not rewrite the problem description mid-repair.
    if (actor.role === UserRole.REQUESTER) {
      const startedWork = await this.prisma.workOrder.findFirst({
        where: { maintenanceRequestId: request.id, startedAt: { not: null } },
        select: { id: true },
      });

      if (startedWork) {
        throw new ConflictException(
          'A technician has already started work on this request',
        );
      }
    }

    const data: Prisma.MaintenanceRequestUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.category !== undefined) data.category = dto.category;
    if (dto.priority !== undefined) data.priority = dto.priority;

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('No changes were provided');
    }

    const diff = diffAuditFields(maintenanceRequestAuditValues(request), {
      ...maintenanceRequestAuditValues(request),
      ...(dto.title !== undefined ? { title: dto.title } : {}),
      ...(dto.description !== undefined ? { description: dto.description } : {}),
      ...(dto.category !== undefined ? { category: dto.category } : {}),
      ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
    });

    const updateOperation = this.prisma.maintenanceRequest.update({
      where: { id: request.id },
      data,
      select: maintenanceRequestSelect,
    });

    // An edit that changed nothing observable is not an audit event.
    if (!diff) {
      return updateOperation;
    }

    const [updated] = await this.prisma.$transaction([
      updateOperation,
      this.prisma.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.MAINTENANCE_REQUEST_UPDATED,
          entityType: ActivityEntityType.MAINTENANCE_REQUEST,
          entityId: request.id,
          buildingId: request.buildingId,
          description: `Updated maintenance request "${request.title}"`,
          previousValues: diff.previousValues,
          newValues: diff.newValues,
          metadata: { changedFields: diff.changedFields },
        }),
      }),
    ]);

    this.logger.log(`Maintenance request ${updated.id} updated.`);
    return updated;
  }

  async updateStatus(
    id: string,
    dto: UpdateMaintenanceStatusDto,
    actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestDetail> {
    const request = await this.getAccessRowOrThrow(id);

    if (!canChangeMaintenanceStatus(actor, request)) {
      throw new ForbiddenException(
        'You are not allowed to change the status of this maintenance request',
      );
    }

    if (request.status === dto.status) {
      return this.getDetailOrThrow(id);
    }

    if (!canTransitionMaintenanceStatus(request.status, dto.status)) {
      throw new ConflictException(
        `A request cannot move from ${request.status} to ${dto.status}`,
      );
    }

    // Work only starts when somebody is responsible for it. Without this, a
    // manager could mark a request IN_PROGRESS (or ON_HOLD) while no technician
    // is assigned, leaving a request that looks under way but belongs to no one.
    if (
      (dto.status === MaintenanceStatus.IN_PROGRESS ||
        dto.status === MaintenanceStatus.ON_HOLD) &&
      request.assignedTechnicianId === null
    ) {
      throw new ConflictException(
        'Assign a technician before starting or pausing this request',
      );
    }

    // Closing confirms the repair from the building's side, so it stays with
    // the manager even for the technician who did the work.
    if (
      actor.role === UserRole.TECHNICIAN &&
      dto.status === MaintenanceStatus.CLOSED
    ) {
      throw new ForbiddenException('Only a facility manager can close a request');
    }

    const updateOperation = this.prisma.maintenanceRequest.update({
      where: { id: request.id },
      data: { status: dto.status },
      select: maintenanceRequestSelect,
    });

    // The requester is told what changed in the same commit that changed it,
    // and so is the audit trail.
    const [updated] = await this.prisma.$transaction([
      updateOperation,
      this.prisma.outboxEvent.create({
        data: this.events.prepare({
          type: 'maintenance-request.status-changed',
          payload: {
            requestId: request.id,
            from: request.status,
            to: dto.status,
          },
        }).data,
      }),
      this.prisma.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: this.statusAuditAction(request, dto.status),
          entityType: ActivityEntityType.MAINTENANCE_REQUEST,
          entityId: request.id,
          buildingId: request.buildingId,
          description: `Moved maintenance request "${request.title}" from ${request.status} to ${dto.status}`,
          previousValues: { status: request.status },
          newValues: { status: dto.status },
          metadata: { from: request.status, to: dto.status },
        }),
      }),
    ]);

    this.logger.log(`Maintenance request ${updated.id} status changed to ${updated.status}.`);
    return updated;
  }

  async assignTechnician(
    id: string,
    dto: AssignTechnicianDto,
    actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestDetail> {
    const request = await this.getAccessRowOrThrow(id);

    if (!canAssignTechnician(actor, request)) {
      throw new ForbiddenException(
        'You are not allowed to assign a technician to this request',
      );
    }

    if (request.status === MaintenanceStatus.CLOSED) {
      throw new ConflictException('A closed request cannot be assigned');
    }

    // The technician id is client input, so it is checked against the account
    // table instead of being written straight into the row.
    const technician = await this.prisma.user.findFirst({
      where: {
        id: dto.technicianId,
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

    if (
      !isOrganisationWide(actor) &&
      technician.buildingId !== request.buildingId
    ) {
      throw new BadRequestException('The technician does not work in this building');
    }

    if (request.assignedTechnicianId === technician.id) {
      return this.getDetailOrThrow(id);
    }

    const updateOperation = this.prisma.maintenanceRequest.update({
      where: { id: request.id },
      data: { assignedTechnician: { connect: { id: technician.id } } },
      select: maintenanceRequestSelect,
    });

    const [updated] = await this.prisma.$transaction([
      updateOperation,
      this.prisma.outboxEvent.create({
        data: this.events.prepare({
          type: 'maintenance-request.assigned',
          payload: { requestId: request.id, technicianId: technician.id },
        }).data,
      }),
      this.prisma.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.MAINTENANCE_REQUEST_ASSIGNED,
          entityType: ActivityEntityType.MAINTENANCE_REQUEST,
          entityId: request.id,
          buildingId: request.buildingId,
          description: `Assigned a technician to maintenance request "${request.title}"`,
          previousValues: { assignedTechnicianId: request.assignedTechnicianId },
          newValues: { assignedTechnicianId: technician.id },
        }),
      }),
    ]);

    this.logger.log(`Technician assigned to maintenance request ${updated.id}.`);
    return updated;
  }

  /**
   * Writes the binaries first and the metadata second, deleting the binaries
   * again if the metadata write fails, so a failed upload leaves no orphans.
   */
  async addImages(
    id: string,
    files: readonly UploadedImageFile[] | undefined,
    actor: AuthenticatedUser,
  ): Promise<MaintenanceImageMeta[]> {
    const request = await this.getAccessRowOrThrow(id);

    if (!canUploadMaintenanceImages(actor, request)) {
      throw new ForbiddenException(
        'You are not allowed to attach images to this maintenance request',
      );
    }

    const validated = assertUploadedImages(files);
    const savedKeys: string[] = [];
    const imageIds: string[] = [];

    try {
      const rows: Prisma.MaintenanceImageCreateManyInput[] = [];

      for (const file of validated) {
        // The image id is generated up front so its public URL can be stored
        // with the row instead of updated afterwards.
        const imageId = randomUUID();
        const saved = await this.storage.save({
          data: file.data,
          extension: file.extension,
        });
        savedKeys.push(saved.key);
        imageIds.push(imageId);

        rows.push({
          id: imageId,
          requestId: request.id,
          storageKey: saved.key,
          imageUrl: this.imageUrlFor(request.id, imageId),
          originalFilename: file.originalFilename,
          mimeType: file.mimeType,
          fileSize: saved.size,
        });
      }

      await this.prisma.maintenanceImage.createMany({ data: rows });

      return await this.prisma.maintenanceImage.findMany({
        where: { id: { in: imageIds } },
        select: maintenanceImageSelect,
        orderBy: { createdAt: 'asc' },
      });
    } catch (error) {
      await Promise.all(
        savedKeys.map((key) => this.storage.remove(key).catch(() => undefined)),
      );
      throw error;
    }
  }

  /** The manager's answer to the requester, and the requester's reply. */
  async addComment(
    id: string,
    dto: CreateRequestCommentDto,
    actor: AuthenticatedUser,
  ): Promise<RequestCommentView> {
    const request = await this.getAccessRowOrThrow(id);

    if (!canCommentOnMaintenanceRequest(actor, request)) {
      throw new ForbiddenException(
        'You are not allowed to reply on this maintenance request',
      );
    }

    return this.prisma.maintenanceRequestComment.create({
      data: {
        requestId: request.id,
        authorId: actor.id,
        body: dto.body,
      },
      select: requestCommentSelect,
    });
  }

  async listComments(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<RequestCommentView[]> {
    await this.getViewableOrThrow(id, actor);

    return this.prisma.maintenanceRequestComment.findMany({
      where: { requestId: id },
      select: requestCommentSelect,
      orderBy: { createdAt: 'asc' },
    });
  }

  async listImages(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<MaintenanceImageMeta[]> {
    await this.getViewableOrThrow(id, actor);

    return this.prisma.maintenanceImage.findMany({
      where: { requestId: id },
      select: maintenanceImageSelect,
      orderBy: { createdAt: 'asc' },
    });
  }

  async openImage(
    id: string,
    imageId: string,
    actor: AuthenticatedUser,
  ): Promise<MaintenanceImageContent> {
    await this.getViewableOrThrow(id, actor);

    const image = await this.prisma.maintenanceImage.findFirst({
      where: { id: imageId, requestId: id },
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

  /**
   * The domain action a status change represents. Module 2 has no separate
   * approve/reject transition, so the lifecycle carries the meaning: starting
   * work is the approval, and closing a request that never had a technician is
   * the rejection. The mapping is deliberately identical to the one the
   * analytics module reports, so both views agree.
   */
  private statusAuditAction(
    request: Pick<RequestAuditRow, 'status' | 'assignedTechnicianId'>,
    nextStatus: MaintenanceStatus,
  ): ActivityAction {
    if (
      nextStatus === MaintenanceStatus.IN_PROGRESS &&
      request.status === MaintenanceStatus.OPEN
    ) {
      return ActivityAction.MAINTENANCE_REQUEST_APPROVED;
    }

    switch (nextStatus) {
      case MaintenanceStatus.RESOLVED:
        return ActivityAction.MAINTENANCE_REQUEST_RESOLVED;
      case MaintenanceStatus.CLOSED:
        return request.assignedTechnicianId
          ? ActivityAction.MAINTENANCE_REQUEST_CLOSED
          : ActivityAction.MAINTENANCE_REQUEST_REJECTED;
      default:
        return ActivityAction.MAINTENANCE_REQUEST_STATUS_CHANGED;
    }
  }

  /** Public (still authorised) path stored next to the image metadata. */
  private imageUrlFor(requestId: string, imageId: string): string {
    return `/maintenance-requests/${requestId}/images/${imageId}/content`;
  }

  private async resolveBuildingForCreate(
    requestedBuildingId: string | undefined,
    actor: AuthenticatedUser,
  ): Promise<string> {
    // A requester always reports for their own building. A building id in the
    // body is ignored, so a client cannot file a request for another building.
    if (actor.role === UserRole.REQUESTER) {
      const ownBuilding = await this.prisma.user.findFirst({
        where: { id: actor.id, deletedAt: null },
        select: { buildingId: true },
      });

      if (!ownBuilding?.buildingId) {
        throw new BadRequestException(
          'Your account is not linked to a building, so you cannot submit a request. Ask an administrator to assign you to one.',
        );
      }

      const building = await this.prisma.building.findUnique({
        where: { id: ownBuilding.buildingId },
        select: { id: true },
      });

      if (!building) {
        throw new BadRequestException(
          'The building linked to your account no longer exists. Ask an administrator to assign you to one.',
        );
      }

      return building.id;
    }

    if (!requestedBuildingId) {
      const ownBuilding = actorBuildingId(actor);

      if (!ownBuilding) {
        throw new BadRequestException(
          'buildingId is required: your account is not linked to a building',
        );
      }

      return ownBuilding;
    }

    if (!canAccessBuilding(actor, requestedBuildingId)) {
      throw new ForbiddenException('You cannot submit requests for this building');
    }

    const building = await this.prisma.building.findUnique({
      where: { id: requestedBuildingId },
      select: { id: true },
    });

    if (!building) {
      throw new BadRequestException('Unknown building');
    }

    return building.id;
  }

  private buildWhere(
    query: QueryMaintenanceRequestsDto,
    actor: AuthenticatedUser,
  ): Prisma.MaintenanceRequestWhereInput {
    const conditions: Prisma.MaintenanceRequestWhereInput[] = [
      this.scopeFor(actor, query.buildingId),
    ];

    if (query.status) conditions.push({ status: query.status });
    if (query.priority) conditions.push({ priority: query.priority });
    if (query.category) conditions.push({ category: query.category });

    const createdAt: Prisma.DateTimeFilter = {};
    if (query.createdFrom) createdAt.gte = new Date(query.createdFrom);
    if (query.createdTo) createdAt.lte = new Date(query.createdTo);
    if (Object.keys(createdAt).length > 0) conditions.push({ createdAt });

    return { AND: conditions };
  }

  /**
   * Row visibility by role. Role checks alone would let any technician read the
   * whole building, so the scope is pushed into the query itself.
   */
  private scopeFor(
    actor: AuthenticatedUser,
    requestedBuildingId?: string,
  ): Prisma.MaintenanceRequestWhereInput {
    if (isOrganisationWide(actor)) {
      return requestedBuildingId ? { buildingId: requestedBuildingId } : {};
    }

    const ownBuilding = actorBuildingId(actor);

    switch (actor.role) {
      case UserRole.FACILITY_MANAGER: {
        const managed = buildingsManagedBy(actor);

        if (requestedBuildingId && !managed.includes(requestedBuildingId)) {
          throw new ForbiddenException(
            'You cannot list requests for this building',
          );
        }

        // A manager without a building manages nothing.
        return { buildingId: { in: managed } };
      }
      case UserRole.TECHNICIAN:
        if (requestedBuildingId) {
          throw new ForbiddenException(
            'Technicians list the requests assigned to them, not a building',
          );
        }
        return { assignedTechnicianId: actor.id };
      default:
        if (requestedBuildingId && requestedBuildingId !== ownBuilding) {
          throw new ForbiddenException(
            'You cannot list requests for this building',
          );
        }
        return { createdById: actor.id };
    }
  }

  private async getAccessRowOrThrow(id: string): Promise<RequestAuditRow> {
    const request = await this.prisma.maintenanceRequest.findUnique({
      where: { id },
      select: requestAuditSelect,
    });

    if (!request) {
      throw new NotFoundException('Maintenance request not found');
    }

    return request;
  }

  private async getViewableOrThrow(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<RequestAuditRow> {
    const request = await this.getAccessRowOrThrow(id);

    if (!canViewMaintenanceRequest(actor, request)) {
      throw new ForbiddenException(
        'You are not allowed to access this maintenance request',
      );
    }

    return request;
  }

  private async getDetailOrThrow(id: string): Promise<MaintenanceRequestDetail> {
    const request = await this.prisma.maintenanceRequest.findUnique({
      where: { id },
      select: maintenanceRequestSelect,
    });

    if (!request) {
      throw new NotFoundException('Maintenance request not found');
    }

    return request;
  }

  async remove(id: string, actor: AuthenticatedUser): Promise<void> {
    const request = await this.getAccessRowOrThrow(id);

    if (!canViewMaintenanceRequest(actor, request)) {
      throw new ForbiddenException('You are not allowed to access this maintenance request');
    }

    // Requesters may only delete their own requests.
    if (actor.role === UserRole.REQUESTER && request.createdById !== actor.id) {
      throw new ForbiddenException('You may only delete your own requests');
    }

    // Preserve history: only OPEN requests with no work orders can be deleted.
    if (request.status !== MaintenanceStatus.OPEN) {
      throw new ConflictException('Only open requests can be deleted');
    }

    const workOrderCount = await this.prisma.workOrder.count({
      where: { maintenanceRequestId: id },
    });
    if (workOrderCount > 0) {
      throw new ConflictException('Requests with work orders cannot be deleted');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.maintenanceRequest.delete({ where: { id } });
      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.MAINTENANCE_REQUEST_CLOSED,
          entityType: ActivityEntityType.MAINTENANCE_REQUEST,
          entityId: id,
          buildingId: request.buildingId,
          description: `Deleted maintenance request "${request.title}"`,
          previousValues: { status: request.status },
          newValues: null,
          metadata: { deleted: true },
        }),
      });
    });
  }
}
