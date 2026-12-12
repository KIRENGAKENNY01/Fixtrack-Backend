import { Injectable, Logger } from '@nestjs/common';
import { OutboxEventStatus } from '../common/enums/outbox-event-status.enum.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { StoredDomainEvent } from './domain/notification-events.js';
import { NotificationDispatcher } from './handlers/notification-dispatcher.service.js';

/** An event stuck in PROCESSING for longer than this is treated as abandoned. */
const STUCK_AFTER_MS = 5 * 60 * 1_000;

const MAX_ATTEMPTS = 5;

/**
 * Drains the outbox: an event that could not be turned into notifications is
 * retried on the next tick, and one that keeps failing is parked as FAILED with
 * the reason, instead of disappearing.
 *
 * Dispatch is at-least-once. That is safe because the notification writer's
 * dedupe key is derived from the event id, so a second attempt cannot notify
 * anybody twice.
 */
@Injectable()
export class OutboxDispatcher {
  private readonly logger = new Logger(OutboxDispatcher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  async dispatchPending(now: Date = new Date(), limit = 50): Promise<number> {
    // Recover events whose worker died between claim and completion.
    await this.prisma.outboxEvent.updateMany({
      where: {
        status: OutboxEventStatus.PROCESSING,
        occurredAt: { lt: new Date(now.getTime() - STUCK_AFTER_MS) },
      },
      data: { status: OutboxEventStatus.PENDING },
    });

    const events = await this.prisma.outboxEvent.findMany({
      where: { status: OutboxEventStatus.PENDING },
      orderBy: { occurredAt: 'asc' },
      take: limit,
    });

    let handled = 0;

    for (const event of events) {
      // Conditional claim: two instances must not process the same event at
      // the same time (they would race on the dedupe key, but skipping the
      // duplicate work is cheaper than relying on it).
      const claim = await this.prisma.outboxEvent.updateMany({
        where: { id: event.id, status: OutboxEventStatus.PENDING },
        data: {
          status: OutboxEventStatus.PROCESSING,
          attempts: { increment: 1 },
        },
      });

      if (claim.count === 0) {
        continue;
      }

      const attempts = event.attempts + 1;

      try {
        await this.dispatcher.dispatch({
          id: event.id,
          type: event.type,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId,
          payload: event.payload,
          occurredAt: event.occurredAt,
        } satisfies StoredDomainEvent);

        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: { status: OutboxEventStatus.PROCESSED, processedAt: new Date() },
        });
        handled += 1;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);

        if (attempts >= MAX_ATTEMPTS) {
          this.logger.error(
            `Outbox event ${event.id} (${event.type}) failed permanently: ${reason}`,
          );
          await this.prisma.outboxEvent.update({
            where: { id: event.id },
            data: {
              status: OutboxEventStatus.FAILED,
              lastError: reason,
            },
          });
          continue;
        }

        this.logger.warn(
          `Outbox event ${event.id} (${event.type}) failed, will retry: ${reason}`,
        );
        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: { status: OutboxEventStatus.PENDING, lastError: reason },
        });
      }
    }

    return handled;
  }
}
