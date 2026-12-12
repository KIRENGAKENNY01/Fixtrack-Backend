import { Inject, Injectable } from '@nestjs/common';
import { NotificationDeliveryStatus } from '../../common/enums/notification-delivery-status.enum.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  NOTIFICATION_QUEUE,
  type NotificationQueue,
} from './notification-queue.interface.js';

/** A row stuck in PROCESSING for longer than this is treated as abandoned. */
const STUCK_AFTER_MS = 10 * 60 * 1_000;

/**
 * Finds deliveries whose retry is due and hands them back to the queue. This
 * is what makes the pipeline correct without Redis: the delivery rows are the
 * durable schedule, and the queue only decides how quickly the work is picked
 * up.
 */
@Injectable()
export class NotificationDeliverySweeper {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICATION_QUEUE) private readonly queue: NotificationQueue,
  ) {}

  async sweep(now: Date = new Date(), limit = 50): Promise<number> {
    // A worker that died mid-attempt leaves the row in PROCESSING; return it to
    // the schedule so it is retried instead of being stranded.
    await this.prisma.notificationDelivery.updateMany({
      where: {
        status: NotificationDeliveryStatus.PROCESSING,
        lastAttemptAt: { lt: new Date(now.getTime() - STUCK_AFTER_MS) },
      },
      data: { status: NotificationDeliveryStatus.PENDING },
    });

    const due = await this.prisma.notificationDelivery.findMany({
      where: {
        status: NotificationDeliveryStatus.PENDING,
        nextAttemptAt: { lte: now },
      },
      select: { id: true },
      orderBy: { nextAttemptAt: 'asc' },
      take: limit,
    });

    for (const delivery of due) {
      await this.queue.enqueue(delivery.id);
    }

    return due.length;
  }
}
