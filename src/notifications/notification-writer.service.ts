import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../generated/prisma/client.js';
import { NotificationChannel } from '../common/enums/notification-channel.enum.js';
import { NotificationDeliveryStatus } from '../common/enums/notification-delivery-status.enum.js';
import type { NotificationType } from '../common/enums/notification-type.enum.js';
import { isUniqueConstraintViolation } from '../common/prisma/prisma-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { StoredDomainEvent } from './domain/notification-events.js';
import {
  NOTIFICATION_QUEUE,
  type NotificationQueue,
} from './queue/notification-queue.interface.js';

export interface WriteNotificationInput {
  event: StoredDomainEvent;
  recipientId: string;
  type: NotificationType;
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
  /** Skips the preference lookup; used by callers that already resolved them. */
  channels?: NotificationChannel[];
}

/**
 * Creates the notification row and its per-channel deliveries. Every caller
 * goes through here, so idempotency, preferences and enqueueing are decided in
 * exactly one place.
 */
@Injectable()
export class NotificationWriterService {
  private readonly logger = new Logger(NotificationWriterService.name);
  private readonly maxAttempts: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Inject(NOTIFICATION_QUEUE) private readonly queue: NotificationQueue,
  ) {
    this.maxAttempts = configService.get<number>('NOTIFICATIONS_MAX_ATTEMPTS') ?? 5;
  }

  /**
   * Returns the created notification id, or null when the recipient opted out
   * of every channel or this exact event notification already exists.
   */
  async write(input: WriteNotificationInput): Promise<string | null> {
    const channels =
      input.channels ?? (await this.channelsFor(input.recipientId, input.type));

    if (channels.length === 0) {
      return null;
    }

    const now = new Date();

    try {
      const created = await this.prisma.notification.create({
        data: {
          recipientId: input.recipientId,
          type: input.type,
          channels,
          title: input.title,
          message: input.message,
          metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
          // The source event, the recipient and the type: re-dispatching the
          // same event can never create a second notification.
          dedupeKey: `${input.event.id}:${input.recipientId}:${input.type}`,
          deliveries: {
            create: channels.map((channel) => ({
              channel,
              // An in-app notification is delivered by existing: the row is
              // the inbox entry. Everything else is handed to the queue.
              status:
                channel === NotificationChannel.IN_APP
                  ? NotificationDeliveryStatus.SENT
                  : NotificationDeliveryStatus.PENDING,
              sentAt: channel === NotificationChannel.IN_APP ? now : null,
              nextAttemptAt: now,
              maxAttempts: this.maxAttempts,
            })),
          },
        },
        select: {
          id: true,
          deliveries: { select: { id: true, channel: true } },
        },
      });

      for (const delivery of created.deliveries) {
        if (delivery.channel !== NotificationChannel.IN_APP) {
          // Persisted delivery rows are authoritative. Queue publication is a
          // best-effort accelerator; don't let Redis latency hold an API
          // response or a committed business transaction open.
          void this.queue.enqueue(delivery.id).catch((error: unknown) => {
            this.logger.warn(
              `Delivery ${delivery.id} was saved but could not be published (${error instanceof Error ? error.name : 'QueueError'}); the sweeper will recover it.`,
            );
          });
        }
      }

      this.logger.log(`Created ${input.type} notification ${created.id}.`);
      return created.id;
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        // Another dispatch of the same event already notified this person.
        return null;
      }

      this.logger.error(
        `Could not create a ${input.type} notification for ${input.recipientId}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * The channels a recipient accepts for a type. No preference row means the
   * default, so a new notification type works without a data migration.
   */
  async channelsFor(
    recipientId: string,
    type: NotificationType,
  ): Promise<NotificationChannel[]> {
    const preference = await this.prisma.notificationPreference.findUnique({
      where: { userId_type: { userId: recipientId, type } },
      select: { inApp: true, email: true },
    });

    const inApp = preference?.inApp ?? true;
    const email = preference?.email ?? true;

    return [
      ...(inApp ? [NotificationChannel.IN_APP] : []),
      ...(email ? [NotificationChannel.EMAIL] : []),
    ];
  }
}
