import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaintenanceCategory } from '../../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../../common/enums/maintenance-status.enum.js';
import { UserRole } from '../../common/enums/user-role.enum.js';
import { WorkOrderStatus } from '../../common/enums/work-order-status.enum.js';
import type { AnalyticsPeriod, TrendInterval } from '../analytics-date-range.util.js';
import {
  ANALYTICS_AUDIENCES,
  type AnalyticsAudience,
} from '../analytics-scope.js';

export class AnalyticsPeriodDto {
  @ApiProperty({ enum: ['today', '7d', '30d', '90d', 'custom'], example: '30d' })
  preset!: AnalyticsPeriod;

  @ApiProperty({ format: 'date-time', example: '2026-10-30T00:00:00.000Z' })
  from!: string;

  @ApiProperty({ format: 'date-time', example: '2026-11-28T14:05:00.000Z' })
  to!: string;

  @ApiProperty({ example: 'UTC' })
  timeZone!: string;
}

export class AnalyticsScopeDto {
  @ApiProperty({ enum: Object.values(UserRole), example: UserRole.FACILITY_MANAGER })
  role!: UserRole;

  @ApiProperty({ enum: ANALYTICS_AUDIENCES, example: 'MANAGED_BUILDINGS' })
  audience!: AnalyticsAudience;

  @ApiPropertyOptional({
    type: [String],
    nullable: true,
    example: ['5c6999be-924e-4106-a09b-5731fca3baf7'],
    description: 'The buildings the numbers cover. null means the whole organisation.',
  })
  buildingIds!: string[] | null;
}

export class MaintenanceRequestSummaryDto {
  @ApiProperty({ example: 148 })
  total!: number;

  @ApiProperty({ example: 12, description: 'OPEN plus ON_HOLD: not yet triaged or awaiting information.' })
  pending!: number;

  @ApiProperty({ example: 96, description: 'IN_PROGRESS plus RESOLVED: accepted and worked on.' })
  approved!: number;

  @ApiProperty({ example: 9, description: 'CLOSED without ever being assigned or turned into a work order.' })
  rejected!: number;

  @ApiProperty({ example: 40 })
  closed!: number;

  @ApiProperty({ example: 18 })
  resolved!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    example: { OPEN: 9, IN_PROGRESS: 71, ON_HOLD: 3, RESOLVED: 25, CLOSED: 40 },
    description: 'One entry per MaintenanceStatus, zero-filled.',
  })
  byStatus!: Record<MaintenanceStatus, number>;
}

export class WorkOrderSummaryDto {
  @ApiProperty({ example: 120 })
  total!: number;

  @ApiProperty({ example: 14, description: 'PENDING, ASSIGNED or ACCEPTED: queued but not started.' })
  pending!: number;

  @ApiProperty({ example: 6, description: 'Status ASSIGNED.' })
  assigned!: number;

  @ApiProperty({ example: 21 })
  inProgress!: number;

  @ApiProperty({ example: 2 })
  onHold!: number;

  @ApiProperty({ example: 74 })
  completed!: number;

  @ApiProperty({ example: 9 })
  cancelled!: number;

  @ApiProperty({ example: 11, description: 'Active jobs whose deadline has passed.' })
  overdue!: number;

  @ApiPropertyOptional({
    nullable: true,
    example: 5400,
    description: 'Mean of completedAt − startedAt over completed jobs created in the window.',
  })
  averageResolutionSeconds!: number | null;

  @ApiPropertyOptional({ nullable: true, example: 1.5 })
  averageResolutionHours!: number | null;

  @ApiProperty({ example: 68, description: 'Completed jobs with two valid timestamps behind the average.' })
  resolutionSampleSize!: number;
}

export class WorkOrderBreakdownDto extends WorkOrderSummaryDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    example: { LOW: 20, MEDIUM: 51, HIGH: 33, CRITICAL: 16 },
    description: 'One entry per MaintenancePriority, zero-filled.',
  })
  byPriority!: Record<MaintenancePriority, number>;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    example: { PENDING: 6, ASSIGNED: 6, ACCEPTED: 2, IN_PROGRESS: 21, ON_HOLD: 2, COMPLETED: 74, CANCELLED: 9 },
    description: 'One entry per WorkOrderStatus, zero-filled.',
  })
  byStatus!: Record<WorkOrderStatus, number>;
}

export class AnalyticsOverviewDto {
  @ApiProperty({ type: AnalyticsScopeDto })
  scope!: AnalyticsScopeDto;

  @ApiProperty({ type: AnalyticsPeriodDto })
  period!: AnalyticsPeriodDto;

  @ApiPropertyOptional({
    type: MaintenanceRequestSummaryDto,
    nullable: true,
    description: 'null for a technician, whose analytics are work-order only.',
  })
  maintenanceRequests!: MaintenanceRequestSummaryDto | null;

  @ApiPropertyOptional({
    type: WorkOrderSummaryDto,
    nullable: true,
    description: 'null for a requester, whose analytics are request only.',
  })
  workOrders!: WorkOrderSummaryDto | null;
}

export class MaintenanceRequestAnalyticsDto {
  @ApiProperty({ type: AnalyticsScopeDto })
  scope!: AnalyticsScopeDto;

  @ApiProperty({ type: AnalyticsPeriodDto })
  period!: AnalyticsPeriodDto;

  @ApiProperty({ type: MaintenanceRequestSummaryDto })
  data!: MaintenanceRequestSummaryDto;
}

export class WorkOrderAnalyticsDto {
  @ApiProperty({ type: AnalyticsScopeDto })
  scope!: AnalyticsScopeDto;

  @ApiProperty({ type: AnalyticsPeriodDto })
  period!: AnalyticsPeriodDto;

  @ApiProperty({ type: WorkOrderBreakdownDto })
  data!: WorkOrderBreakdownDto;
}

export class TechnicianPerformanceDto {
  @ApiProperty({ format: 'uuid' })
  technicianId!: string;

  @ApiProperty({ example: 'Marta' })
  firstName!: string;

  @ApiProperty({ example: 'Klein' })
  lastName!: string;

  @ApiProperty({ example: 'tech@fixtrack.local' })
  email!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  buildingId!: string | null;

  @ApiProperty({ example: 24, description: 'Every work order assigned to the technician in the window.' })
  assignedWorkOrders!: number;

  @ApiProperty({ example: 18 })
  completedWorkOrders!: number;

  @ApiProperty({ example: 2 })
  pendingWorkOrders!: number;

  @ApiProperty({ example: 3 })
  inProgressWorkOrders!: number;

  @ApiProperty({ example: 0 })
  onHoldWorkOrders!: number;

  @ApiProperty({ example: 1 })
  cancelledWorkOrders!: number;

  @ApiProperty({ example: 2 })
  overdueWorkOrders!: number;

  @ApiPropertyOptional({ nullable: true, example: 5400 })
  averageResolutionSeconds!: number | null;

  @ApiPropertyOptional({ nullable: true, example: 1.5 })
  averageResolutionHours!: number | null;

  @ApiProperty({ example: 18 })
  resolutionSampleSize!: number;

  @ApiProperty({ example: 75, description: 'completed / assigned × 100, two decimals.' })
  completionRate!: number;
}

export class AnalyticsPageMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 7 })
  total!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;
}

export class TechnicianPerformancePageDto {
  @ApiProperty({ type: [TechnicianPerformanceDto] })
  data!: TechnicianPerformanceDto[];

  @ApiProperty({ type: AnalyticsPageMetaDto })
  meta!: AnalyticsPageMetaDto;
}

export class TechnicianAnalyticsDto extends TechnicianPerformancePageDto {
  @ApiProperty({ type: AnalyticsScopeDto })
  scope!: AnalyticsScopeDto;

  @ApiProperty({ type: AnalyticsPeriodDto })
  period!: AnalyticsPeriodDto;
}

export class CategoryBreakdownDto {
  @ApiProperty({ enum: Object.values(MaintenanceCategory) })
  category!: MaintenanceCategory;

  @ApiProperty({ example: 31 })
  count!: number;

  @ApiProperty({ example: 20.95 })
  percentage!: number;
}

export class CategoryAnalyticsDto {
  @ApiProperty({ type: AnalyticsScopeDto })
  scope!: AnalyticsScopeDto;

  @ApiProperty({ type: AnalyticsPeriodDto })
  period!: AnalyticsPeriodDto;

  @ApiProperty({ example: 148 })
  total!: number;

  @ApiProperty({ type: [CategoryBreakdownDto] })
  data!: CategoryBreakdownDto[];
}

export class PriorityBreakdownDto {
  @ApiProperty({ enum: Object.values(MaintenancePriority) })
  priority!: MaintenancePriority;

  @ApiProperty({ example: 42 })
  count!: number;

  @ApiProperty({ example: 28.38 })
  percentage!: number;
}

export class PriorityAnalyticsDto {
  @ApiProperty({ type: AnalyticsScopeDto })
  scope!: AnalyticsScopeDto;

  @ApiProperty({ type: AnalyticsPeriodDto })
  period!: AnalyticsPeriodDto;

  @ApiProperty({ example: 148 })
  total!: number;

  @ApiProperty({ type: [PriorityBreakdownDto] })
  data!: PriorityBreakdownDto[];
}

export class BuildingCategoryDto {
  @ApiProperty({ enum: Object.values(MaintenanceCategory) })
  category!: MaintenanceCategory;

  @ApiProperty({ example: 12 })
  count!: number;
}

export class BuildingPerformanceDto {
  @ApiProperty({ format: 'uuid' })
  buildingId!: string;

  @ApiProperty({ example: 'Maple Tower' })
  name!: string;

  @ApiProperty({ example: 'MPL' })
  code!: string;

  @ApiProperty({ example: 63 })
  totalRequests!: number;

  @ApiProperty({ example: 8, description: 'OPEN plus ON_HOLD.' })
  pendingRequests!: number;

  @ApiProperty({ example: 71 })
  totalWorkOrders!: number;

  @ApiProperty({ example: 48 })
  completedWorkOrders!: number;

  @ApiProperty({ example: 9 })
  pendingWorkOrders!: number;

  @ApiProperty({ example: 4 })
  overdueWorkOrders!: number;

  @ApiPropertyOptional({ nullable: true, example: 6120 })
  averageResolutionSeconds!: number | null;

  @ApiPropertyOptional({ nullable: true, example: 1.7 })
  averageResolutionHours!: number | null;

  @ApiProperty({ example: 44 })
  resolutionSampleSize!: number;

  @ApiProperty({
    type: [BuildingCategoryDto],
    description: 'Up to three most frequent categories in the window.',
  })
  topCategories!: BuildingCategoryDto[];
}

export class BuildingAnalyticsDto {
  @ApiProperty({ type: AnalyticsScopeDto })
  scope!: AnalyticsScopeDto;

  @ApiProperty({ type: AnalyticsPeriodDto })
  period!: AnalyticsPeriodDto;

  @ApiProperty({ type: [BuildingPerformanceDto] })
  data!: BuildingPerformanceDto[];

  @ApiProperty({ type: AnalyticsPageMetaDto })
  meta!: AnalyticsPageMetaDto;
}

export class TrendPointDto {
  @ApiProperty({ example: '2026-11-01', description: 'Bucket start, a local calendar date.' })
  bucket!: string;

  @ApiProperty({ example: 12 })
  created!: number;
}

export class WorkOrderTrendPointDto extends TrendPointDto {
  @ApiProperty({ example: 9, description: 'Jobs completed inside this bucket.' })
  completed!: number;
}

export class TrendAnalyticsDto {
  @ApiProperty({ type: AnalyticsScopeDto })
  scope!: AnalyticsScopeDto;

  @ApiProperty({ type: AnalyticsPeriodDto })
  period!: AnalyticsPeriodDto;

  @ApiProperty({ enum: ['day', 'week', 'month'], example: 'day' })
  interval!: TrendInterval;

  @ApiPropertyOptional({
    type: [TrendPointDto],
    nullable: true,
    description: 'Requests created per bucket; null for a technician.',
  })
  requests!: TrendPointDto[] | null;

  @ApiPropertyOptional({
    type: [WorkOrderTrendPointDto],
    nullable: true,
    description: 'Work orders created and completed per bucket; null for a requester.',
  })
  workOrders!: WorkOrderTrendPointDto[] | null;
}
