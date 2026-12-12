import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { NotificationChannel } from '../../common/enums/notification-channel.enum.js';
import { NotificationType } from '../../common/enums/notification-type.enum.js';

export const NOTIFICATION_SORT_FIELDS = ['createdAt', 'isRead'] as const;

export type NotificationSortField = (typeof NOTIFICATION_SORT_FIELDS)[number];

/** Query strings are always strings, so the boolean is parsed explicitly. */
function parseBoolean({ value }: { value: unknown }): unknown {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

export class QueryNotificationsDto {
  @ApiPropertyOptional({ type: Number, default: 1, minimum: 1 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ type: Number, default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional({
    description: 'true for read notifications, false for unread ones.',
  })
  @IsOptional()
  @Transform(parseBoolean)
  @IsBoolean()
  isRead?: boolean;

  @ApiPropertyOptional({ enum: Object.values(NotificationType) })
  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType;

  @ApiPropertyOptional({
    enum: Object.values(NotificationChannel),
    description: 'Only notifications that were delivered over this channel.',
  })
  @IsOptional()
  @IsEnum(NotificationChannel)
  channel?: NotificationChannel;

  @ApiPropertyOptional({ enum: NOTIFICATION_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(NOTIFICATION_SORT_FIELDS)
  sortBy: NotificationSortField = 'createdAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}
