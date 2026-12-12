import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { MaintenanceCategory } from '../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../common/enums/maintenance-status.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import { WorkOrderStatus } from '../common/enums/work-order-status.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { isOrganisationWide } from '../common/policies/building-scope.js';
import { ACTIVE_WORK_ORDER_STATUSES } from '../common/policies/work-order-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  resolveDateRange,
  resolveTrendInterval,
  trendBucketLabels,
  type ResolvedDateRange,
  type TrendInterval,
} from './analytics-date-range.util.js';
import {
  calculateCompletionRate,
  calculateSharePercentage,
  emptyCounts,
  PENDING_WORK_ORDER_STATUSES,
  roundSeconds,
  secondsToHours,
  sum,
} from './analytics-metrics.js';
import {
  applyRequestScopeSql,
  applyWorkOrderScopeSql,
  requestScopeWhere,
  resolveAnalyticsScope,
  workOrderScopeWhere,
  type AnalyticsScope,
} from './analytics-scope.js';
import type {
  AnalyticsOverviewDto,
  AnalyticsPeriodDto,
  AnalyticsScopeDto,
  BuildingAnalyticsDto,
  BuildingPerformanceDto,
  CategoryAnalyticsDto,
  MaintenanceRequestAnalyticsDto,
  MaintenanceRequestSummaryDto,
  PriorityAnalyticsDto,
  TechnicianAnalyticsDto,
  TechnicianPerformanceDto,
  TrendAnalyticsDto,
  WorkOrderAnalyticsDto,
  WorkOrderBreakdownDto,
} from './dto/analytics-response.dto.js';
import type {
  AnalyticsRangeQueryDto,
  BuildingAnalyticsQueryDto,
  MaintenanceRequestAnalyticsQueryDto,
  OverviewQueryDto,
  TechnicianAnalyticsQueryDto,
  TechnicianAnalyticsSortField,
  TrendAnalyticsQueryDto,
  WorkOrderAnalyticsQueryDto,
} from './dto/analytics-query.dto.js';
import { inList, SqlConditions, SqlParams } from './sql.util.js';

interface AnalyticsContext {
  scope: AnalyticsScope;
  period: ResolvedDateRange;
  now: Date;
}

interface RequestFilters {
  status?: MaintenanceStatus;
  category?: MaintenanceCategory;
  priority?: MaintenancePriority;
}

interface WorkOrderFilters {
  status?: WorkOrderStatus;
  priority?: MaintenancePriority;
  technicianId?: string;
}

/** A summary is a plain object; only the response DTO is a class. */
type WorkOrderSummary = Omit<WorkOrderBreakdownDto, 'byPriority'>;

interface ResolutionView {
  averageResolutionSeconds: number | null;
  averageResolutionHours: number | null;
  resolutionSampleSize: number;
}

interface ResolutionRow {
  averageResolutionSeconds: number | null;
  resolutionSampleSize: number;
}

interface BucketRow {
  bucket: string;
  count: number;
}

interface TechnicianAggregateRow {
  technicianId: string;
  firstName: string;
  lastName: string;
  email: string;
  buildingId: string | null;
  assignedWorkOrders: number;
  completedWorkOrders: number;
  pendingWorkOrders: number;
  inProgressWorkOrders: number;
  onHoldWorkOrders: number;
  cancelledWorkOrders: number;
  overdueWorkOrders: number;
  averageResolutionSeconds: number | null;
  resolutionSampleSize: number;
}

/** Column each technician sort key maps to; the union type keeps SQL safe. */
const TECHNICIAN_SORT_COLUMNS: Record<TechnicianAnalyticsSortField, string> = {
  firstName: 'u."firstName"',
  assignedWorkOrders: '"assignedWorkOrders"',
  completedWorkOrders: '"completedWorkOrders"',
  overdueWorkOrders: '"overdueWorkOrders"',
  averageResolutionSeconds: '"averageResolutionSeconds"',
};

/**
 * A request counts as rejected when it is CLOSED without ever being triaged:
 * no technician was assigned and no work order was ever raised from it. A
 * CLOSED request that did produce a work order was completed or withdrawn
 * mid-flight, not rejected. This mapping exists because Module 2 stores the
 * request lifecycle as OPEN → IN_PROGRESS → RESOLVED → CLOSED rather than a
 * separate APPROVED/REJECTED status.
 */
const REJECTED_REQUESTS_WHERE: Prisma.MaintenanceRequestWhereInput = {
  status: MaintenanceStatus.CLOSED,
  assignedTechnicianId: null,
  workOrders: { none: {} },
};

function emptyCountMap<T extends string>(
  ids: readonly string[],
  values: readonly T[],
): Map<string, Record<T, number>> {
  return new Map(ids.map((id) => [id, emptyCounts(values)]));
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The dashboard header: request and work order totals for the caller's scope.
   * A block the role has no business reading is null rather than zero, so a
   * technician dashboard cannot be mistaken for an empty organisation.
   */
  async overview(
    query: OverviewQueryDto,
    actor: AuthenticatedUser,
  ): Promise<AnalyticsOverviewDto> {
    const context = await this.prepare(query, actor);

    const [maintenanceRequests, workOrders] = await Promise.all([
      context.scope.canSeeRequests
        ? this.requestSummary(context)
        : Promise.resolve(null),
      context.scope.canSeeWorkOrders
        ? this.workOrderSummary(context).then((summary) =>
            this.withoutBreakdown(summary),
          )
        : Promise.resolve(null),
    ]);

    return {
      scope: this.scopeMeta(context.scope, actor),
      period: this.periodMeta(context.period),
      maintenanceRequests,
      workOrders,
    };
  }

  /** Request totals and the status breakdown, with an explicit rejected count. */
  async maintenanceRequests(
    query: MaintenanceRequestAnalyticsQueryDto,
    actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestAnalyticsDto> {
    const context = await this.prepare(query, actor);
    this.assertCanSee(context.scope.canSeeRequests, 'maintenance request');

    return {
      scope: this.scopeMeta(context.scope, actor),
      period: this.periodMeta(context.period),
      data: await this.requestSummary(context, {
        status: query.status,
        category: query.category,
        priority: query.priority,
      }),
    };
  }

  /** Work order totals, status and priority breakdowns, resolution time. */
  async workOrders(
    query: WorkOrderAnalyticsQueryDto,
    actor: AuthenticatedUser,
  ): Promise<WorkOrderAnalyticsDto> {
    const context = await this.prepare(query, actor);
    this.assertCanSee(context.scope.canSeeWorkOrders, 'work order');

    const filters: WorkOrderFilters = {
      status: query.status,
      priority: query.priority,
      technicianId: await this.technicianFilter(query.technicianId, context.scope),
    };

    const [summary, priorityRows] = await Promise.all([
      this.workOrderSummary(context, filters),
      this.prisma.workOrder.groupBy({
        by: ['priority'],
        where: this.workOrderWhere(context, filters),
        _count: { _all: true },
      }),
    ]);

    const byPriority = emptyCounts(Object.values(MaintenancePriority));
    for (const row of priorityRows) {
      byPriority[row.priority] = row._count._all;
    }

    const data: WorkOrderBreakdownDto = {
      ...summary,
      byPriority,
      byStatus: summary.byStatus,
    };

    return {
      scope: this.scopeMeta(context.scope, actor),
      period: this.periodMeta(context.period),
      data,
    };
  }

  /**
   * One row per technician, aggregated in a single grouped query over the
   * technician directory and its work orders — no query per technician.
   */
  async technicians(
    query: TechnicianAnalyticsQueryDto,
    actor: AuthenticatedUser,
  ): Promise<TechnicianAnalyticsDto> {
    const context = await this.prepare(query, actor);
    this.assertCanSee(context.scope.canSeeTechnicians, 'technician');

    if (query.technicianId) {
      await this.assertTechnicianInScope(query.technicianId, context.scope);
    }

    const totalParams = new SqlParams();
    const totalConditions = this.technicianDirectorySql(
      totalParams,
      context.scope,
      query.technicianId,
    );
    const totalRow = await this.prisma.$queryRawUnsafe<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total FROM users u WHERE ${totalConditions.text}`,
      ...totalParams.all,
    );
    const total = totalRow[0]?.total ?? 0;

    const scope = this.scopeMeta(context.scope, actor);
    const period = this.periodMeta(context.period);
    const meta = { page: query.page, limit: query.limit, total, totalPages: 0 };

    if (total === 0) {
      return { scope, period, data: [], meta };
    }

    const params = new SqlParams();
    const directory = this.technicianDirectorySql(
      params,
      context.scope,
      query.technicianId,
    );
    const joined = new SqlConditions();
    joined.add(`wo."createdAt" >= ${params.bind(context.period.from)}`);
    joined.add(`wo."createdAt" <= ${params.bind(context.period.to)}`);
    applyWorkOrderScopeSql(joined, params, context.scope);
    this.applyWorkOrderFilterSql(joined, params, {
      status: query.status,
      priority: query.priority,
    });

    const nowParam = params.bind(context.now);
    const limitParam = params.bind(query.limit);
    const offsetParam = params.bind((query.page - 1) * query.limit);
    const direction = query.sortOrder === 'asc' ? 'ASC' : 'DESC';
    const orderBy = `${TECHNICIAN_SORT_COLUMNS[query.sortBy]} ${direction} NULLS LAST`;

    // Every value is a bound parameter; only the whitelisted sort column and
    // direction are interpolated.
    const rows = await this.prisma.$queryRawUnsafe<TechnicianAggregateRow[]>(
      `SELECT
         u.id AS "technicianId",
         u."firstName" AS "firstName",
         u."lastName" AS "lastName",
         u.email AS "email",
         u."buildingId" AS "buildingId",
         COUNT(wo.id)::int AS "assignedWorkOrders",
         (COUNT(wo.id) FILTER (WHERE wo.status = 'COMPLETED'))::int AS "completedWorkOrders",
         (COUNT(wo.id) FILTER (WHERE wo.status IN ('PENDING', 'ASSIGNED', 'ACCEPTED')))::int AS "pendingWorkOrders",
         (COUNT(wo.id) FILTER (WHERE wo.status = 'IN_PROGRESS'))::int AS "inProgressWorkOrders",
         (COUNT(wo.id) FILTER (WHERE wo.status = 'ON_HOLD'))::int AS "onHoldWorkOrders",
         (COUNT(wo.id) FILTER (WHERE wo.status = 'CANCELLED'))::int AS "cancelledWorkOrders",
         (COUNT(wo.id) FILTER (
           WHERE wo."deadline" IS NOT NULL
             AND wo."deadline" < ${nowParam}
             AND wo.status IN ('PENDING', 'ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'ON_HOLD')
         ))::int AS "overdueWorkOrders",
         (AVG(EXTRACT(EPOCH FROM (wo."completedAt" - wo."startedAt"))) FILTER (
           WHERE wo.status = 'COMPLETED'
             AND wo."startedAt" IS NOT NULL
             AND wo."completedAt" > wo."startedAt"
         ))::float8 AS "averageResolutionSeconds",
         (COUNT(wo.id) FILTER (
           WHERE wo.status = 'COMPLETED'
             AND wo."startedAt" IS NOT NULL
             AND wo."completedAt" > wo."startedAt"
         ))::int AS "resolutionSampleSize"
       FROM users u
       LEFT JOIN work_orders wo
         ON wo."technicianId" = u.id
        AND ${joined.text}
       WHERE ${directory.text}
       GROUP BY u.id, u."firstName", u."lastName", u.email, u."buildingId"
       ORDER BY ${orderBy}, u."firstName" ASC, u.id ASC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      ...params.all,
    );

    const data: TechnicianPerformanceDto[] = rows.map((row) => {
      const resolution = this.resolutionView(
        row.averageResolutionSeconds,
        row.resolutionSampleSize,
      );

      return {
        technicianId: row.technicianId,
        firstName: row.firstName,
        lastName: row.lastName,
        email: row.email,
        buildingId: row.buildingId,
        assignedWorkOrders: row.assignedWorkOrders,
        completedWorkOrders: row.completedWorkOrders,
        pendingWorkOrders: row.pendingWorkOrders,
        inProgressWorkOrders: row.inProgressWorkOrders,
        onHoldWorkOrders: row.onHoldWorkOrders,
        cancelledWorkOrders: row.cancelledWorkOrders,
        overdueWorkOrders: row.overdueWorkOrders,
        ...resolution,
        completionRate: calculateCompletionRate(
          row.completedWorkOrders,
          row.assignedWorkOrders,
        ),
      };
    });

    return {
      scope,
      period,
      data,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  /** Requests by category, largest first, as one grouped query. */
  async categories(
    query: MaintenanceRequestAnalyticsQueryDto,
    actor: AuthenticatedUser,
  ): Promise<CategoryAnalyticsDto> {
    const context = await this.prepare(query, actor);
    this.assertCanSee(context.scope.canSeeRequests, 'maintenance request');

    const rows = await this.prisma.maintenanceRequest.groupBy({
      by: ['category'],
      where: this.requestWhere(context, {
        status: query.status,
        category: query.category,
        priority: query.priority,
      }),
      _count: { _all: true },
    });

    const byCategory = emptyCounts(Object.values(MaintenanceCategory));
    for (const row of rows) {
      byCategory[row.category] = row._count._all;
    }

    const total = sum(Object.values(byCategory));
    const data = Object.values(MaintenanceCategory)
      .map((category) => ({
        category,
        count: byCategory[category],
        percentage: calculateSharePercentage(byCategory[category], total),
      }))
      .sort(
        (left, right) =>
          right.count - left.count ||
          left.category.localeCompare(right.category),
      );

    return {
      scope: this.scopeMeta(context.scope, actor),
      period: this.periodMeta(context.period),
      total,
      data,
    };
  }

  /** Requests by priority, highest first, as one grouped query. */
  async priorities(
    query: MaintenanceRequestAnalyticsQueryDto,
    actor: AuthenticatedUser,
  ): Promise<PriorityAnalyticsDto> {
    const context = await this.prepare(query, actor);
    this.assertCanSee(context.scope.canSeeRequests, 'maintenance request');

    const rows = await this.prisma.maintenanceRequest.groupBy({
      by: ['priority'],
      where: this.requestWhere(context, {
        status: query.status,
        category: query.category,
        priority: query.priority,
      }),
      _count: { _all: true },
    });

    const byPriority = emptyCounts(Object.values(MaintenancePriority));
    for (const row of rows) {
      byPriority[row.priority] = row._count._all;
    }

    const total = sum(Object.values(byPriority));
    const data = Object.values(MaintenancePriority)
      .map((priority) => ({
        priority,
        count: byPriority[priority],
        percentage: calculateSharePercentage(byPriority[priority], total),
      }))
      .sort(
        (left, right) =>
          right.count - left.count ||
          left.priority.localeCompare(right.priority),
      );

    return {
      scope: this.scopeMeta(context.scope, actor),
      period: this.periodMeta(context.period),
      total,
      data,
    };
  }

  /**
   * Per-building statistics. The page of buildings is read first, then five
   * grouped queries cover the whole page at once — the number of queries does
   * not grow with the number of buildings.
   */
  async buildings(
    query: BuildingAnalyticsQueryDto,
    actor: AuthenticatedUser,
  ): Promise<BuildingAnalyticsDto> {
    const context = await this.prepare(query, actor);
    this.assertCanSee(context.scope.canSeeBuildings, 'building');

    const where: Prisma.BuildingWhereInput = context.scope.buildingIds
      ? { id: { in: context.scope.buildingIds } }
      : {};

    const [total, page] = await Promise.all([
      this.prisma.building.count({ where }),
      this.prisma.building.findMany({
        where,
        select: { id: true, name: true, code: true },
        orderBy: { [query.sortBy]: query.sortOrder },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    const scope = this.scopeMeta(context.scope, actor);
    const period = this.periodMeta(context.period);
    const meta = {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    };
    const ids = page.map((building) => building.id);

    if (ids.length === 0) {
      return { scope, period, data: [], meta };
    }

    const withinPeriod = {
      gte: context.period.from,
      lte: context.period.to,
    };

    const [requestRows, workOrderRows, overdueRows, categoryRows, resolutionRows] =
      await Promise.all([
        this.prisma.maintenanceRequest.groupBy({
          by: ['buildingId', 'status'],
          where: { buildingId: { in: ids }, createdAt: withinPeriod },
          _count: { _all: true },
        }),
        this.prisma.workOrder.groupBy({
          by: ['buildingId', 'status'],
          where: { buildingId: { in: ids }, createdAt: withinPeriod },
          _count: { _all: true },
        }),
        this.prisma.workOrder.groupBy({
          by: ['buildingId'],
          where: {
            buildingId: { in: ids },
            createdAt: withinPeriod,
            deadline: { lt: context.now },
            status: { in: [...ACTIVE_WORK_ORDER_STATUSES] },
          },
          _count: { _all: true },
        }),
        this.prisma.maintenanceRequest.groupBy({
          by: ['buildingId', 'category'],
          where: { buildingId: { in: ids }, createdAt: withinPeriod },
          _count: { _all: true },
        }),
        this.buildingResolution(ids, context),
      ]);

    const requests = emptyCountMap(ids, Object.values(MaintenanceStatus));
    for (const row of requestRows) {
      const counts = requests.get(row.buildingId);
      if (counts) {
        counts[row.status] = row._count._all;
      }
    }

    const workOrders = emptyCountMap(ids, Object.values(WorkOrderStatus));
    for (const row of workOrderRows) {
      const counts = workOrders.get(row.buildingId);
      if (counts) {
        counts[row.status] = row._count._all;
      }
    }

    const overdue = new Map(overdueRows.map((row) => [row.buildingId, row._count._all]));
    const categories = new Map<string, Map<MaintenanceCategory, number>>();
    for (const row of categoryRows) {
      const perBuilding = categories.get(row.buildingId) ?? new Map();
      perBuilding.set(row.category, row._count._all);
      categories.set(row.buildingId, perBuilding);
    }
    const resolutions = new Map(
      resolutionRows.map((row) => [row.buildingId, row]),
    );

    const data: BuildingPerformanceDto[] = page.map((building) => {
      const requestCounts = requests.get(building.id) ?? emptyCounts(Object.values(MaintenanceStatus));
      const workOrderCounts = workOrders.get(building.id) ?? emptyCounts(Object.values(WorkOrderStatus));
      const resolution = resolutions.get(building.id);
      const topCategories = [...(categories.get(building.id)?.entries() ?? [])]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .slice(0, 3)
        .map(([category, count]) => ({ category, count }));

      return {
        buildingId: building.id,
        name: building.name,
        code: building.code,
        totalRequests: sum(Object.values(requestCounts)),
        pendingRequests:
          requestCounts[MaintenanceStatus.OPEN] +
          requestCounts[MaintenanceStatus.ON_HOLD],
        totalWorkOrders: sum(Object.values(workOrderCounts)),
        completedWorkOrders: workOrderCounts[WorkOrderStatus.COMPLETED],
        pendingWorkOrders: PENDING_WORK_ORDER_STATUSES.reduce(
          (totalPending, status) => totalPending + workOrderCounts[status],
          0,
        ),
        overdueWorkOrders: overdue.get(building.id) ?? 0,
        ...this.resolutionView(
          resolution?.averageResolutionSeconds ?? null,
          resolution?.resolutionSampleSize ?? 0,
        ),
        topCategories,
      };
    });

    return { scope, period, data, meta };
  }

  /**
   * Time series. Buckets are produced by PostgreSQL in the requested timezone
   * and zero-filled here, so a chart is continuous even on quiet days.
   */
  async trends(
    query: TrendAnalyticsQueryDto,
    actor: AuthenticatedUser,
  ): Promise<TrendAnalyticsDto> {
    const context = await this.prepare(query, actor);
    const interval = resolveTrendInterval(context.period, query.interval);
    const labels = trendBucketLabels(context.period, interval);

    const [requestRows, createdRows, completedRows] = await Promise.all([
      context.scope.canSeeRequests
        ? this.requestBuckets(context, interval)
        : Promise.resolve(null),
      context.scope.canSeeWorkOrders
        ? this.workOrderBuckets(context, interval, 'createdAt')
        : Promise.resolve(null),
      context.scope.canSeeWorkOrders
        ? this.workOrderBuckets(context, interval, 'completedAt')
        : Promise.resolve(null),
    ]);

    const requestCounts = new Map(
      (requestRows ?? []).map((row) => [row.bucket, row.count]),
    );
    const createdCounts = new Map(
      (createdRows ?? []).map((row) => [row.bucket, row.count]),
    );
    const completedCounts = new Map(
      (completedRows ?? []).map((row) => [row.bucket, row.count]),
    );

    return {
      scope: this.scopeMeta(context.scope, actor),
      period: this.periodMeta(context.period),
      interval,
      requests: requestRows
        ? labels.map((bucket) => ({
            bucket,
            created: requestCounts.get(bucket) ?? 0,
          }))
        : null,
      workOrders: createdRows
        ? labels.map((bucket) => ({
            bucket,
            created: createdCounts.get(bucket) ?? 0,
            completed: completedCounts.get(bucket) ?? 0,
          }))
        : null,
    };
  }

  /** Request totals plus the derived pending/approved/rejected split. */
  private async requestSummary(
    context: AnalyticsContext,
    filters: RequestFilters = {},
  ): Promise<MaintenanceRequestSummaryDto> {
    const where = this.requestWhere(context, filters);

    const [statusRows, rejected] = await Promise.all([
      this.prisma.maintenanceRequest.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
      this.prisma.maintenanceRequest.count({
        where: { AND: [where, REJECTED_REQUESTS_WHERE] },
      }),
    ]);

    const byStatus = emptyCounts(Object.values(MaintenanceStatus));
    for (const row of statusRows) {
      byStatus[row.status] = row._count._all;
    }

    return {
      total: sum(Object.values(byStatus)),
      pending: byStatus.OPEN + byStatus.ON_HOLD,
      approved: byStatus.IN_PROGRESS + byStatus.RESOLVED,
      rejected,
      closed: byStatus.CLOSED,
      resolved: byStatus.RESOLVED,
      byStatus,
    };
  }

  /** Work order totals, overdue count and resolution time. */
  private async workOrderSummary(
    context: AnalyticsContext,
    filters: WorkOrderFilters = {},
  ): Promise<WorkOrderSummary> {
    const where = this.workOrderWhere(context, filters);

    const [statusRows, overdue, resolution] = await Promise.all([
      this.prisma.workOrder.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
      this.prisma.workOrder.count({
        where: { AND: [where, this.overdueWhere(context.now)] },
      }),
      this.resolution(context, filters),
    ]);

    const byStatus = emptyCounts(Object.values(WorkOrderStatus));
    for (const row of statusRows) {
      byStatus[row.status] = row._count._all;
    }

    return {
      total: sum(Object.values(byStatus)),
      pending: PENDING_WORK_ORDER_STATUSES.reduce(
        (total, status) => total + byStatus[status],
        0,
      ),
      assigned: byStatus.ASSIGNED,
      inProgress: byStatus.IN_PROGRESS,
      onHold: byStatus.ON_HOLD,
      completed: byStatus.COMPLETED,
      cancelled: byStatus.CANCELLED,
      overdue,
      ...resolution,
      byStatus,
    };
  }

  /**
   * Average resolution time, in seconds, over completed jobs created in the
   * window. Prisma cannot average a computed duration, so this is SQL.
   */
  private async resolution(
    context: AnalyticsContext,
    filters: WorkOrderFilters = {},
  ): Promise<ResolutionView> {
    const params = new SqlParams();
    const conditions = new SqlConditions();
    conditions.add(`wo.status = 'COMPLETED'`);
    conditions.add(`wo."startedAt" IS NOT NULL`);
    conditions.add(`wo."completedAt" > wo."startedAt"`);
    conditions.add(`wo."createdAt" >= ${params.bind(context.period.from)}`);
    conditions.add(`wo."createdAt" <= ${params.bind(context.period.to)}`);
    applyWorkOrderScopeSql(conditions, params, context.scope);
    this.applyWorkOrderFilterSql(conditions, params, filters);

    const rows = await this.prisma.$queryRawUnsafe<ResolutionRow[]>(
      `SELECT
         AVG(EXTRACT(EPOCH FROM (wo."completedAt" - wo."startedAt")))::float8 AS "averageResolutionSeconds",
         COUNT(*)::int AS "resolutionSampleSize"
       FROM work_orders wo
       WHERE ${conditions.text}`,
      ...params.all,
    );

    return this.resolutionView(
      rows[0]?.averageResolutionSeconds ?? null,
      rows[0]?.resolutionSampleSize ?? 0,
    );
  }

  /** Average resolution time per building for one page of buildings. */
  private async buildingResolution(
    buildingIds: string[],
    context: AnalyticsContext,
  ): Promise<Array<ResolutionRow & { buildingId: string }>> {
    const params = new SqlParams();
    const conditions = new SqlConditions();
    conditions.add(`wo.status = 'COMPLETED'`);
    conditions.add(`wo."startedAt" IS NOT NULL`);
    conditions.add(`wo."completedAt" > wo."startedAt"`);
    conditions.add(`wo."createdAt" >= ${params.bind(context.period.from)}`);
    conditions.add(`wo."createdAt" <= ${params.bind(context.period.to)}`);
    conditions.add(inList('wo."buildingId"', buildingIds, params));

    return this.prisma.$queryRawUnsafe<
      Array<ResolutionRow & { buildingId: string }>
    >(
      `SELECT
         wo."buildingId" AS "buildingId",
         AVG(EXTRACT(EPOCH FROM (wo."completedAt" - wo."startedAt")))::float8 AS "averageResolutionSeconds",
         COUNT(*)::int AS "resolutionSampleSize"
       FROM work_orders wo
       WHERE ${conditions.text}
       GROUP BY wo."buildingId"`,
      ...params.all,
    );
  }

  private async requestBuckets(
    context: AnalyticsContext,
    interval: TrendInterval,
  ): Promise<BucketRow[]> {
    const params = new SqlParams();
    const conditions = new SqlConditions();
    conditions.add(`r."createdAt" >= ${params.bind(context.period.from)}`);
    conditions.add(`r."createdAt" <= ${params.bind(context.period.to)}`);
    applyRequestScopeSql(conditions, params, context.scope);
    const bucket = params.bind(interval);
    const timeZone = params.bind(context.period.timeZone);
    const format = params.bind(
      interval === 'hour' ? 'YYYY-MM-DD"T"HH24:00' : 'YYYY-MM-DD',
    );

    return this.prisma.$queryRawUnsafe<BucketRow[]>(
      `SELECT
         to_char(date_trunc(${bucket}::text, (r."createdAt" AT TIME ZONE ${timeZone}::text)), ${format}::text) AS bucket,
         COUNT(*)::int AS count
       FROM maintenance_requests r
       WHERE ${conditions.text}
       GROUP BY 1
       ORDER BY 1`,
      ...params.all,
    );
  }

  /**
   * A created series filters on createdAt; a completed series filters on
   * completedAt, because "completed in this period" is a fact about the
   * completion, not about when the job was opened.
   */
  private async workOrderBuckets(
    context: AnalyticsContext,
    interval: TrendInterval,
    column: 'createdAt' | 'completedAt',
  ): Promise<BucketRow[]> {
    const params = new SqlParams();
    const conditions = new SqlConditions();
    conditions.add(
      `wo."${column}" >= ${params.bind(context.period.from)}`,
    );
    conditions.add(`wo."${column}" <= ${params.bind(context.period.to)}`);

    if (column === 'completedAt') {
      conditions.add(`wo.status = 'COMPLETED'`);
    }

    applyWorkOrderScopeSql(conditions, params, context.scope);
    const bucket = params.bind(interval);
    const timeZone = params.bind(context.period.timeZone);
    const format = params.bind(
      interval === 'hour' ? 'YYYY-MM-DD"T"HH24:00' : 'YYYY-MM-DD',
    );

    return this.prisma.$queryRawUnsafe<BucketRow[]>(
      `SELECT
         to_char(date_trunc(${bucket}::text, (wo."${column}" AT TIME ZONE ${timeZone}::text)), ${format}::text) AS bucket,
         COUNT(*)::int AS count
       FROM work_orders wo
       WHERE ${conditions.text}
       GROUP BY 1
       ORDER BY 1`,
      ...params.all,
    );
  }

  private requestWhere(
    context: AnalyticsContext,
    filters: RequestFilters = {},
  ): Prisma.MaintenanceRequestWhereInput {
    const clauses: Prisma.MaintenanceRequestWhereInput[] = [
      requestScopeWhere(context.scope),
      { createdAt: { gte: context.period.from, lte: context.period.to } },
    ];

    if (filters.status) {
      clauses.push({ status: filters.status });
    }

    if (filters.category) {
      clauses.push({ category: filters.category });
    }

    if (filters.priority) {
      clauses.push({ priority: filters.priority });
    }

    return { AND: clauses };
  }

  private workOrderWhere(
    context: AnalyticsContext,
    filters: WorkOrderFilters = {},
  ): Prisma.WorkOrderWhereInput {
    const clauses: Prisma.WorkOrderWhereInput[] = [
      workOrderScopeWhere(context.scope),
      { createdAt: { gte: context.period.from, lte: context.period.to } },
    ];

    if (filters.status) {
      clauses.push({ status: filters.status });
    }

    if (filters.priority) {
      clauses.push({ priority: filters.priority });
    }

    if (filters.technicianId) {
      clauses.push({ technicianId: filters.technicianId });
    }

    return { AND: clauses };
  }

  private applyWorkOrderFilterSql(
    conditions: SqlConditions,
    params: SqlParams,
    filters: WorkOrderFilters,
  ): void {
    if (filters.status) {
      conditions.add(`wo.status = ${params.bind(filters.status)}`);
    }

    if (filters.priority) {
      conditions.add(`wo.priority = ${params.bind(filters.priority)}`);
    }

    if (filters.technicianId) {
      conditions.add(`wo."technicianId" = ${params.bind(filters.technicianId)}`);
    }
  }

  /** The directory of technicians a report may include. */
  private technicianDirectorySql(
    params: SqlParams,
    scope: AnalyticsScope,
    technicianId?: string,
  ): SqlConditions {
    const conditions = new SqlConditions();
    conditions.add(`u.role = 'TECHNICIAN'`);
    conditions.add(`u.status = 'ACTIVE'`);
    conditions.add(`u."deletedAt" IS NULL`);

    if (scope.technicianId) {
      conditions.add(`u.id = ${params.bind(scope.technicianId)}`);
    }

    if (technicianId) {
      conditions.add(`u.id = ${params.bind(technicianId)}`);
    }

    if (scope.buildingIds) {
      conditions.add(inList('u."buildingId"', scope.buildingIds, params));
    }

    return conditions;
  }

  /** A technician may only ask about themselves. */
  private async technicianFilter(
    technicianId: string | undefined,
    scope: AnalyticsScope,
  ): Promise<string | undefined> {
    if (!technicianId) {
      return undefined;
    }

    await this.assertTechnicianInScope(technicianId, scope);

    return technicianId;
  }

  /**
   * Rejects a technician outside the caller's scope instead of answering with
   * an empty report, which would look like "this person did nothing".
   */
  private async assertTechnicianInScope(
    technicianId: string,
    scope: AnalyticsScope,
  ): Promise<void> {
    if (scope.technicianId && scope.technicianId !== technicianId) {
      throw new ForbiddenException(
        'You can only read your own technician analytics',
      );
    }

    const where: Prisma.UserWhereInput = {
      id: technicianId,
      role: UserRole.TECHNICIAN,
      deletedAt: null,
    };

    if (scope.buildingIds) {
      where.buildingId = { in: scope.buildingIds };
    }

    const technician = await this.prisma.user.findFirst({
      where,
      select: { id: true },
    });

    if (!technician) {
      throw new ForbiddenException(
        'That technician is outside your analytics scope',
      );
    }
  }

  /**
   * Resolves the role's scope and the explicit building filter. An
   * administrator may read any existing building; a manager only their own; a
   * technician or requester only their home building.
   */
  private async resolveScope(
    actor: AuthenticatedUser,
    requestedBuildingId?: string,
  ): Promise<AnalyticsScope> {
    const base = resolveAnalyticsScope(actor);

    if (!requestedBuildingId) {
      return base;
    }

    if (isOrganisationWide(actor)) {
      const building = await this.prisma.building.findUnique({
        where: { id: requestedBuildingId },
        select: { id: true },
      });

      if (!building) {
        throw new NotFoundException('Building not found');
      }

      return { ...base, buildingIds: [requestedBuildingId] };
    }

    if (base.buildingIds?.includes(requestedBuildingId)) {
      return { ...base, buildingIds: [requestedBuildingId] };
    }

    if (actor.buildingId === requestedBuildingId) {
      return { ...base, buildingIds: [requestedBuildingId] };
    }

    throw new ForbiddenException(
      'You cannot read analytics for this building',
    );
  }

  private async prepare(
    query: AnalyticsRangeQueryDto,
    actor: AuthenticatedUser,
  ): Promise<AnalyticsContext> {
    const now = new Date();
    const period = resolveDateRange(
      {
        period: query.period,
        from: query.from,
        to: query.to,
        timeZone: query.timezone,
      },
      now,
    );

    return { scope: await this.resolveScope(actor, query.buildingId), period, now };
  }

  private overdueWhere(now: Date): Prisma.WorkOrderWhereInput {
    return {
      deadline: { lt: now },
      status: { in: [...ACTIVE_WORK_ORDER_STATUSES] },
    };
  }

  /** The overview documents totals only, so the breakdown maps are dropped. */
  private withoutBreakdown(
    summary: WorkOrderSummary,
  ): Omit<WorkOrderSummary, 'byStatus'> {
    const { byStatus: _status, ...totals } = summary;

    return totals;
  }

  private resolutionView(
    seconds: number | null,
    sampleSize: number,
  ): ResolutionView {
    const average = sampleSize > 0 ? roundSeconds(seconds) : null;

    return {
      averageResolutionSeconds: average,
      averageResolutionHours: secondsToHours(average),
      resolutionSampleSize: sampleSize,
    };
  }

  private scopeMeta(
    scope: AnalyticsScope,
    actor: AuthenticatedUser,
  ): AnalyticsScopeDto {
    return {
      role: actor.role,
      audience: scope.audience,
      buildingIds: scope.buildingIds,
    };
  }

  private periodMeta(period: ResolvedDateRange): AnalyticsPeriodDto {
    return {
      preset: period.preset,
      from: period.from.toISOString(),
      to: period.to.toISOString(),
      timeZone: period.timeZone,
    };
  }

  private assertCanSee(allowed: boolean, subject: string): void {
    if (!allowed) {
      throw new ForbiddenException(
        `Your role cannot read ${subject} analytics`,
      );
    }
  }
}
