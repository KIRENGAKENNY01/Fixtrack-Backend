import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MaintenanceCategory } from '../../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../../common/enums/maintenance-status.enum.js';
import { WorkOrderStatus } from '../../common/enums/work-order-status.enum.js';
import {
  ANALYTICS_PERIODS,
  TREND_INTERVALS,
  type AnalyticsPeriod,
  type TrendInterval,
} from '../analytics-date-range.util.js';

/**
 * The filters every analytics endpoint understands.
 *
 * `period` has no initialiser on purpose: leaving it out while sending `from`
 * and `to` means a custom range, and leaving everything out means 30 days.
 */
export class AnalyticsRangeQueryDto {
  @ApiPropertyOptional({
    enum: ANALYTICS_PERIODS,
    default: '30d',
    description:
      'Preset window ending now. `today` is the current local day; `7d`, `30d` and `90d` include today. A `from`/`to` pair selects a custom range and takes precedence over this value, so a default preset left selected by a dashboard does not cause a 400.'
  })
  @IsOptional()
  @IsIn(ANALYTICS_PERIODS)
  period?: AnalyticsPeriod;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-11-01',
    description:
      'Start of a custom range. A bare date is local midnight; a full timestamp is taken literally.',
  })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-11-28',
    description:
      'End of a custom range, inclusive. A bare date covers the whole local day.',
  })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiPropertyOptional({
    type: String,
    default: 'UTC',
    example: 'Europe/Paris',
    description:
      'IANA timezone used for day, week and month boundaries. Storage is always UTC; this only moves the calendar edges.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone = 'UTC';

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Restrict to one building. Requests outside the caller’s scope are refused, not silently emptied.',
  })
  @IsOptional()
  @IsUUID('4')
  buildingId?: string;
}

export class OverviewQueryDto extends AnalyticsRangeQueryDto {}

export class MaintenanceRequestAnalyticsQueryDto extends AnalyticsRangeQueryDto {
  @ApiPropertyOptional({ enum: Object.values(MaintenanceStatus) })
  @IsOptional()
  @IsEnum(MaintenanceStatus)
  status?: MaintenanceStatus;

  @ApiPropertyOptional({ enum: Object.values(MaintenanceCategory) })
  @IsOptional()
  @IsEnum(MaintenanceCategory)
  category?: MaintenanceCategory;

  @ApiPropertyOptional({ enum: Object.values(MaintenancePriority) })
  @IsOptional()
  @IsEnum(MaintenancePriority)
  priority?: MaintenancePriority;
}

export class WorkOrderAnalyticsQueryDto extends AnalyticsRangeQueryDto {
  @ApiPropertyOptional({ enum: Object.values(WorkOrderStatus) })
  @IsOptional()
  @IsEnum(WorkOrderStatus)
  status?: WorkOrderStatus;

  @ApiPropertyOptional({ enum: Object.values(MaintenancePriority) })
  @IsOptional()
  @IsEnum(MaintenancePriority)
  priority?: MaintenancePriority;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only work orders assigned to this technician.',
  })
  @IsOptional()
  @IsUUID('4')
  technicianId?: string;
}

export const TECHNICIAN_ANALYTICS_SORT_FIELDS = [
  'firstName',
  'assignedWorkOrders',
  'completedWorkOrders',
  'overdueWorkOrders',
  'averageResolutionSeconds',
] as const;

export type TechnicianAnalyticsSortField =
  (typeof TECHNICIAN_ANALYTICS_SORT_FIELDS)[number];

export class TechnicianAnalyticsQueryDto extends WorkOrderAnalyticsQueryDto {
  @ApiPropertyOptional({ type: Number, default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ type: Number, default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional({
    enum: TECHNICIAN_ANALYTICS_SORT_FIELDS,
    default: 'firstName',
    description:
      'completionRate is calculated per row but not offered as a sort key, so ordering always matches a value the database can compute directly.',
  })
  @IsOptional()
  @IsIn(TECHNICIAN_ANALYTICS_SORT_FIELDS)
  sortBy: TechnicianAnalyticsSortField = 'firstName';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'asc';
}

export const BUILDING_ANALYTICS_SORT_FIELDS = ['name', 'code', 'createdAt'] as const;

export type BuildingAnalyticsSortField =
  (typeof BUILDING_ANALYTICS_SORT_FIELDS)[number];

export class BuildingAnalyticsQueryDto extends AnalyticsRangeQueryDto {
  @ApiPropertyOptional({ type: Number, default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ type: Number, default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional({
    enum: BUILDING_ANALYTICS_SORT_FIELDS,
    default: 'name',
  })
  @IsOptional()
  @IsIn(BUILDING_ANALYTICS_SORT_FIELDS)
  sortBy: BuildingAnalyticsSortField = 'name';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'asc';
}

export class TrendAnalyticsQueryDto extends AnalyticsRangeQueryDto {
  @ApiPropertyOptional({
    enum: TREND_INTERVALS,
    description:
      'Bucket size. Defaults to day up to 92 days, week up to two years, month beyond that.',
  })
  @IsOptional()
  @IsIn(TREND_INTERVALS)
  interval?: TrendInterval;
}
