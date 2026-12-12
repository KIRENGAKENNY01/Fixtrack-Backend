import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { ActivityAction } from '../../common/enums/activity-action.enum.js';
import { ActivityEntityType } from '../../common/enums/activity-entity-type.enum.js';

/**
 * Every filter the activity log endpoints understand. All of them are optional;
 * the role scope is applied by the service and is not expressible here.
 */
export class QueryActivityLogsDto {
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
    enum: Object.values(ActivityAction),
    description: 'Only rows for this action.',
  })
  @IsOptional()
  @IsEnum(ActivityAction)
  action?: ActivityAction;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only rows performed by this account.',
  })
  @IsOptional()
  @IsUUID('4')
  actorId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Only rows for this building. A building outside the caller’s scope is refused, not silently emptied.',
  })
  @IsOptional()
  @IsUUID('4')
  buildingId?: string;

  @ApiPropertyOptional({
    enum: Object.values(ActivityEntityType),
    description: 'Only rows about this kind of record.',
  })
  @IsOptional()
  @IsEnum(ActivityEntityType)
  entityType?: ActivityEntityType;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only rows about this record.',
  })
  @IsOptional()
  @IsUUID('4')
  entityId?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Only rows created at or after this instant (inclusive).',
  })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Only rows created at or before this instant (inclusive).',
  })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiPropertyOptional({
    enum: ['asc', 'desc'],
    default: 'desc',
    description: 'Sort by creation date. Newest first by default.',
  })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Exclude authentication events (login, logout, etc.).',
    default: false,
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  excludeAuth?: boolean;
}
