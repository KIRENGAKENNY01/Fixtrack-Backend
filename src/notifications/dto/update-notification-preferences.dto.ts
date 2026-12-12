import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsBoolean,
  IsEnum,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import { NotificationType } from '../../common/enums/notification-type.enum.js';

export class NotificationPreferenceItemDto {
  @ApiProperty({
    enum: Object.values(NotificationType),
    description: 'The notification type this choice applies to.',
  })
  @IsEnum(NotificationType)
  type!: NotificationType;

  @ApiPropertyOptional({ description: 'Show it in the FixTrack inbox.' })
  @IsOptional()
  @IsBoolean()
  inApp?: boolean;

  @ApiPropertyOptional({ description: 'Send it by email.' })
  @IsOptional()
  @IsBoolean()
  email?: boolean;
}

/**
 * A partial batch: an item that omits a channel leaves the stored value
 * untouched, so a client can turn email off without having to know the in-app
 * setting.
 */
export class UpdateNotificationPreferencesDto {
  @ApiProperty({ type: [NotificationPreferenceItemDto] })
  @ArrayMinSize(1)
  @ArrayMaxSize(Object.values(NotificationType).length)
  @ArrayUnique((item: NotificationPreferenceItemDto) => item.type)
  @ValidateNested({ each: true })
  @Type(() => NotificationPreferenceItemDto)
  preferences!: NotificationPreferenceItemDto[];
}

export class NotificationPreferenceDto {
  @ApiProperty({ enum: Object.values(NotificationType) })
  type!: NotificationType;

  @ApiProperty({ example: true })
  inApp!: boolean;

  @ApiProperty({ example: true })
  email!: boolean;
}

export class NotificationPreferencesResponseDto {
  @ApiProperty({ type: [NotificationPreferenceDto] })
  data!: NotificationPreferenceDto[];
}
