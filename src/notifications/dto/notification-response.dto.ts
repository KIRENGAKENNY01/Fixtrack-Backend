import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Prisma } from '../../generated/prisma/client.js';
import { NotificationChannel } from '../../common/enums/notification-channel.enum.js';
import { NotificationDeliveryStatus } from '../../common/enums/notification-delivery-status.enum.js';
import { NotificationType } from '../../common/enums/notification-type.enum.js';

/** Documentation shapes only — the service returns Prisma projections. */

export class NotificationDeliveryDto {
  @ApiProperty({ enum: Object.values(NotificationChannel), example: NotificationChannel.EMAIL })
  channel!: NotificationChannel;

  @ApiProperty({
    enum: Object.values(NotificationDeliveryStatus),
    example: NotificationDeliveryStatus.SENT,
  })
  status!: NotificationDeliveryStatus;

  @ApiProperty({ example: 1 })
  attempts!: number;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  sentAt!: Date | null;
}

export class NotificationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: Object.values(NotificationType), example: NotificationType.WORK_ORDER_ASSIGNED })
  type!: NotificationType;

  @ApiProperty({
    enum: Object.values(NotificationChannel),
    isArray: true,
    example: [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
  })
  channels!: NotificationChannel[];

  @ApiProperty({ example: 'New work order assigned' })
  title!: string;

  @ApiProperty({ example: '"Replace the bathroom mixer tap" at Maple Tower was assigned to you.' })
  message!: string;

  @ApiProperty({ example: false })
  isRead!: boolean;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  readAt!: Date | null;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    example: {
      workOrderId: 'ca1fa8a4-8bd3-4f9c-9f43-6a0f8c1c2f11',
      actionPath: '/work-orders/ca1fa8a4-8bd3-4f9c-9f43-6a0f8c1c2f11',
    },
    description: 'Safe references to the subject of the notification.',
  })
  metadata!: Prisma.JsonValue;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: [NotificationDeliveryDto] })
  deliveries!: NotificationDeliveryDto[];
}

export class NotificationPageMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 7 })
  total!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;

  @ApiProperty({ example: 3, description: 'Unread notifications across all pages.' })
  unreadCount!: number;
}

export class NotificationPageDto {
  @ApiProperty({ type: [NotificationDto] })
  data!: NotificationDto[];

  @ApiProperty({ type: NotificationPageMetaDto })
  meta!: NotificationPageMetaDto;
}

export class MarkAllReadResponseDto {
  @ApiProperty({ example: 4, description: 'How many notifications were marked as read.' })
  updated!: number;
}
