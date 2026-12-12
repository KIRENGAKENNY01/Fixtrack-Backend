import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { MaintenanceCategory } from '../../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../../common/enums/maintenance-status.enum.js';

export const MAINTENANCE_REQUEST_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'priority',
  'status',
] as const;

export type MaintenanceRequestSortField =
  (typeof MAINTENANCE_REQUEST_SORT_FIELDS)[number];

export class QueryMaintenanceRequestsDto {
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

  @ApiPropertyOptional({ enum: Object.values(MaintenanceStatus) })
  @IsOptional()
  @IsEnum(MaintenanceStatus)
  status?: MaintenanceStatus;

  @ApiPropertyOptional({ enum: Object.values(MaintenancePriority) })
  @IsOptional()
  @IsEnum(MaintenancePriority)
  priority?: MaintenancePriority;

  @ApiPropertyOptional({ enum: Object.values(MaintenanceCategory) })
  @IsOptional()
  @IsEnum(MaintenanceCategory)
  category?: MaintenanceCategory;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Only within your own scope: a facility manager may only filter by their building, a requester by their own building.',
  })
  @IsOptional()
  @IsUUID('4')
  buildingId?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Only requests created at or after this instant.',
  })
  @IsOptional()
  @IsISO8601()
  createdFrom?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Only requests created at or before this instant.',
  })
  @IsOptional()
  @IsISO8601()
  createdTo?: string;

  @ApiPropertyOptional({
    enum: MAINTENANCE_REQUEST_SORT_FIELDS,
    default: 'createdAt',
  })
  @IsOptional()
  @IsIn(MAINTENANCE_REQUEST_SORT_FIELDS)
  sortBy: MaintenanceRequestSortField = 'createdAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}
