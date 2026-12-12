import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';
import { WorkOrderStatus } from '../../common/enums/work-order-status.enum.js';

export const WORK_ORDER_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'deadline',
  'scheduledStartDate',
  'priority',
  'status',
] as const;

export type WorkOrderSortField = (typeof WORK_ORDER_SORT_FIELDS)[number];

/**
 * Deadline buckets, all evaluated against the current status:
 * - overdue:   deadline has passed and the job is not COMPLETED or CANCELLED
 * - today:     deadline falls inside today (UTC) and the job is still active
 * - upcoming:  deadline is after today and the job is still active
 * - completed: the job is COMPLETED, whatever its deadline
 */
export const WORK_ORDER_DUE_WINDOWS = [
  'overdue',
  'today',
  'upcoming',
  'completed',
] as const;

export type WorkOrderDueWindow = (typeof WORK_ORDER_DUE_WINDOWS)[number];

export class QueryWorkOrdersDto {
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
    description:
      'Only within your own scope: a facility manager may filter by a building they manage.',
  })
  @IsOptional()
  @IsUUID('4')
  buildingId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only work orders assigned to this technician.',
  })
  @IsOptional()
  @IsUUID('4')
  technicianId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  maintenanceRequestId?: string;

  @ApiPropertyOptional({
    enum: WORK_ORDER_DUE_WINDOWS,
    description: 'Deadline bucket; combined with the other filters.',
  })
  @IsOptional()
  @IsIn(WORK_ORDER_DUE_WINDOWS)
  dueWindow?: WorkOrderDueWindow;

  @ApiPropertyOptional({ enum: WORK_ORDER_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(WORK_ORDER_SORT_FIELDS)
  sortBy: WorkOrderSortField = 'createdAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}
