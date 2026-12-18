import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationChannel } from '../../common/enums/notification-channel.enum.js';
import { NotificationDeliveryStatus } from '../../common/enums/notification-delivery-status.enum.js';
import { NotificationType } from '../../common/enums/notification-type.enum.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { EMAIL_SERVICE, type EmailService } from '../email/email.interface.js';
import { renderNotificationEmail } from '../email/email-templates.js';
import {
  NOTIFICATION_QUEUE,
  type NotificationQueue,
} from './notification-queue.interface.js';

/**
 * Exponential backoff for the retry schedule: base, 2×base, 4×base… capped at
 * an hour so a long outage does not push the next attempt days away.
 */
export function retryDelayMs(attempt: number, baseMs: number): number {
  const exponential = baseMs * 2 ** Math.max(0, attempt - 1);
  return Math.min(exponential, 60 * 60 * 1_000);
}

/**
 * Performs one delivery attempt and records its outcome.
 *
 * The retry state lives on the delivery row, not on the queue job: BullMQ
 * delivers the id quickly, but attempts, backoff and terminal failure are
 * persisted, so a Redis restart (or running without Redis at all) cannot lose
 * a notification and the behaviour is identical across drivers.
 */
@Injectable()
export class NotificationDeliveryProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationDeliveryProcessor.name);
  private readonly baseDelayMs: number;
  private readonly frontendUrl?: string;
  private readonly workerEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Inject(EMAIL_SERVICE) private readonly email: EmailService,
    @Inject(NOTIFICATION_QUEUE) private readonly queue: NotificationQueue,
  ) {
    this.baseDelayMs =
      configService.get<number>('NOTIFICATIONS_RETRY_BASE_DELAY_MS') ?? 30_000;
    this.frontendUrl = configService.get<string>('FRONTEND_URL');
    this.workerEnabled = configService.get<boolean>('NOTIFICATIONS_WORKER_ENABLED') ?? true;
  }

  /** Wires this processor into whichever queue driver is active. */
  register(): void {
    this.queue.registerProcessor((deliveryId) => this.process(deliveryId));
  }

  onModuleInit(): void {
    if (this.workerEnabled) {
      this.register();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }

  async process(deliveryId: string, now: Date = new Date()): Promise<void> {
    const delivery = await this.prisma.notificationDelivery.findUnique({
      where: { id: deliveryId },
      select: {
        id: true,
        channel: true,
        status: true,
        attempts: true,
        maxAttempts: true,
        notification: {
          select: {
            type: true,
            title: true,
            message: true,
            metadata: true,
            recipient: {
              select: { firstName: true, email: true },
            },
          },
        },
      },
    });

    if (!delivery || delivery.status === NotificationDeliveryStatus.SENT) {
      return;
    }

    if (delivery.status === NotificationDeliveryStatus.SKIPPED) {
      return;
    }

    // Conditional claim: with several workers (or the inline driver racing the
    // sweeper) only one of them moves the row out of PENDING.
    const claim = await this.prisma.notificationDelivery.updateMany({
      where: { id: delivery.id, status: NotificationDeliveryStatus.PENDING },
      data: {
        status: NotificationDeliveryStatus.PROCESSING,
        attempts: { increment: 1 },
        lastAttemptAt: now,
      },
    });

    if (claim.count === 0) {
      return;
    }

    const attempt = delivery.attempts + 1;

    try {
      const outcome = await this.deliver(delivery.channel, delivery.notification);

      if (outcome.skipped) {
        await this.finish(delivery.id, NotificationDeliveryStatus.SKIPPED, outcome.reason);
        return;
      }

      await this.finish(delivery.id, NotificationDeliveryStatus.SENT);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);

      if (attempt >= delivery.maxAttempts) {
        this.logger.error(
          `Delivery ${delivery.id} (${delivery.channel}) failed permanently after ${attempt} attempts: ${reason}`,
        );
        await this.finish(
          delivery.id,
          NotificationDeliveryStatus.FAILED,
          reason,
        );
        return;
      }

      await this.prisma.notificationDelivery.update({
        where: { id: delivery.id },
        data: {
          status: NotificationDeliveryStatus.PENDING,
          lastError: reason,
          nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempt, this.baseDelayMs)),
        },
      });
    }
  }

  private async deliver(
    channel: NotificationChannel,
    notification: {
      type: string;
      title: string;
      message: string;
      metadata: unknown;
      recipient: { firstName: string; email: string };
    },
  ): Promise<{ skipped: false } | { skipped: true; reason: string }> {
    if (channel === NotificationChannel.IN_APP) {
      return { skipped: false };
    }

    if (channel !== NotificationChannel.EMAIL) {
      return {
        skipped: true,
        reason: `The ${channel} channel is not implemented yet`,
      };
    }

    if (!this.email.configured) {
      return { skipped: true, reason: 'Email provider is not configured' };
    }

    const rendered = renderNotificationEmail(
      notification.type as NotificationType,
      {
        recipientName: notification.recipient.firstName,
        title: notification.title,
        message: notification.message,
        actionUrl: this.actionUrl(notification.metadata),
      },
    );

    const result = await this.email.send({
      to: notification.recipient.email,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    return result.status === 'sent'
      ? { skipped: false }
      : { skipped: true, reason: result.reason };
  }

  /** Absolute link for the email button, built from the app's public origin. */
  private actionUrl(metadata: unknown): string | undefined {
    if (!this.frontendUrl) {
      return undefined;
    }

    const path =
      typeof metadata === 'object' && metadata !== null
        ? (metadata as { actionPath?: unknown }).actionPath
        : undefined;

    return typeof path === 'string' ? `${this.frontendUrl.replace(/\/$/, '')}${path}` : undefined;
  }

  private async finish(
    id: string,
    status: NotificationDeliveryStatus,
    lastError?: string,
  ): Promise<void> {
    await this.prisma.notificationDelivery.update({
      where: { id },
      data: {
        status,
        lastError: lastError ?? null,
        sentAt: status === NotificationDeliveryStatus.SENT ? new Date() : null,
      },
    });
  }
}
