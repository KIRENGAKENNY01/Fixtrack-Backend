import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  activityLogScopeWhere,
  assertActivityLogVisible,
  assertCanReadBuilding,
  resolveActivityLogScope,
  type ActivityLogScope,
} from './activity-log-scope.js';
import { sanitizeAuditPayload } from './audit-redaction.js';
import type { ActivityLogDto } from './dto/activity-log-response.dto.js';
import type { QueryActivityLogsDto } from './dto/query-activity-logs.dto.js';

export interface PaginatedActivityLogs {
  data: ActivityLogDto[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Explicit projection: the audit table has no secret columns today, but a
 * future one must not reach a client by accident.
 */
const activityLogSelect = {
  id: true,
  action: true,
  entityType: true,
  entityId: true,
  buildingId: true,
  description: true,
  actorId: true,
  actorEmail: true,
  actorName: true,
  actorRole: true,
  previousValues: true,
  newValues: true,
  metadata: true,
  ipAddress: true,
  userAgent: true,
  createdAt: true,
} satisfies Prisma.ActivityLogSelect;

type ActivityLogRow = Prisma.ActivityLogGetPayload<{
  select: typeof activityLogSelect;
}>;

/**
 * Read side of the audit trail. Every query starts from the caller's scope, so
 * a filter can only narrow what the role already allows — it can never widen
 * it. There is no update or delete method, and no route calls one.
 */
@Injectable()
export class ActivityLogsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(
    query: QueryActivityLogsDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedActivityLogs> {
    const scope = resolveActivityLogScope(actor);

    return this.paginate(query, scope, {});
  }

  async findOne(id: string, actor: AuthenticatedUser): Promise<ActivityLogDto> {
    const scope = resolveActivityLogScope(actor);

    const row = await this.prisma.activityLog.findUnique({
      where: { id },
      select: activityLogSelect,
    });

    if (!row) {
      throw new NotFoundException('Activity log not found');
    }

    assertActivityLogVisible(scope, row);

    return toActivityLogDto(row);
  }

  async findForEntity(
    entityType: ActivityEntityType,
    entityId: string,
    query: QueryActivityLogsDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedActivityLogs> {
    const scope = resolveActivityLogScope(actor);

    return this.paginate(query, scope, { entityType, entityId });
  }

  async findForUser(
    userId: string,
    query: QueryActivityLogsDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedActivityLogs> {
    const scope = resolveActivityLogScope(actor);

    return this.paginate(query, scope, { actorId: userId });
  }

  async findForBuilding(
    buildingId: string,
    query: QueryActivityLogsDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedActivityLogs> {
    const scope = resolveActivityLogScope(actor);

    assertCanReadBuilding(scope, buildingId);

    return this.paginate(query, scope, { buildingId });
  }

  private async paginate(
    query: QueryActivityLogsDto,
    scope: ActivityLogScope,
    forced: Prisma.ActivityLogWhereInput,
  ): Promise<PaginatedActivityLogs> {
    const where = this.buildWhere(query, scope, forced);
    const skip = (query.page - 1) * query.limit;

    const [total, rows] = await Promise.all([
      this.prisma.activityLog.count({ where }),
      this.prisma.activityLog.findMany({
        where,
        select: activityLogSelect,
        // `id` breaks ties so two rows written in the same millisecond cannot
        // swap places between pages.
        orderBy: [{ createdAt: query.sortOrder }, { id: query.sortOrder }],
        skip,
        take: query.limit,
      }),
    ]);

    return {
      data: rows.map(toActivityLogDto),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  private buildWhere(
    query: QueryActivityLogsDto,
    scope: ActivityLogScope,
    forced: Prisma.ActivityLogWhereInput,
  ): Prisma.ActivityLogWhereInput {
    const conditions: Prisma.ActivityLogWhereInput[] = [
      activityLogScopeWhere(scope),
      forced,
    ];

    if (query.buildingId) {
      // Refusing a foreign building is the difference between "nothing there"
      // and "you may not look there".
      assertCanReadBuilding(scope, query.buildingId);
      conditions.push({ buildingId: query.buildingId });
    }

    if (query.action) conditions.push({ action: query.action });
    if (query.actorId) conditions.push({ actorId: query.actorId });
    if (query.excludeAuth) {
      conditions.push({
        action: {
          notIn: [
            'AUTH_REGISTERED',
            'AUTH_LOGIN_SUCCEEDED',
            'AUTH_LOGIN_FAILED',
            'AUTH_LOGOUT',
            'AUTH_PASSWORD_CHANGED',
          ],
        },
      });
    }
    if (query.entityType) conditions.push({ entityType: query.entityType });
    if (query.entityId) conditions.push({ entityId: query.entityId });

    const createdAt: Prisma.DateTimeFilter = {};
    const from = query.from ? new Date(query.from) : null;
    const to = query.to ? new Date(query.to) : null;

    if (from && Number.isNaN(from.getTime())) {
      throw new BadRequestException('from is not a valid date');
    }

    if (to && Number.isNaN(to.getTime())) {
      throw new BadRequestException('to is not a valid date');
    }

    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('from must be before or equal to to');
    }

    if (from) createdAt.gte = from;
    if (to) createdAt.lte = to;
    if (Object.keys(createdAt).length > 0) conditions.push({ createdAt });

    return { AND: conditions };
  }
}

function toActivityLogDto(row: ActivityLogRow): ActivityLogDto {
  return {
    id: row.id,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    buildingId: row.buildingId,
    description: row.description,
    actor: {
      id: row.actorId,
      email: row.actorEmail,
      name: row.actorName,
      role: row.actorRole,
    },
    // Rows are redacted on write; redacting again on read keeps a row written
    // under an older policy from leaking after a rule is tightened.
    previousValues: toRecord(row.previousValues),
    newValues: toRecord(row.newValues),
    metadata: toRecord(row.metadata),
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
    createdAt: row.createdAt,
  };
}

function toRecord(value: Prisma.JsonValue | null): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  return sanitizeAuditPayload(value as Record<string, unknown>);
}
