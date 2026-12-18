import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';
import { isUniqueConstraintViolation } from '../../common/prisma/prisma-errors.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { DomainEventInput } from './notification-events.js';

/** An outbox row that has not been written yet. */
export interface PreparedDomainEvent {
  id: string;
  data: Prisma.OutboxEventCreateInput;
}

/**
 * The write side of the notification system.
 *
 * Business modules never send an email: they record a domain event in the
 * outbox. `prepare()` exists so the event can join the business mutation in one
 * transaction (see `$transaction([update, outboxEvent.create])` in the work
 * order service), which is what makes "the change happened but the
 * notification was lost" impossible.
 */
@Injectable()
export class DomainEventsService {
  private readonly logger = new Logger(DomainEventsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Builds the outbox row without writing it. */
  prepare(event: DomainEventInput): PreparedDomainEvent {
    const id = randomUUID();
    const isWorkOrder = event.type.startsWith('work-order.');

    return {
      id,
      data: {
        id,
        type: event.type,
        aggregateType: isWorkOrder ? 'WorkOrder' : 'MaintenanceRequest',
        aggregateId: isWorkOrder
          ? (event.payload as { workOrderId: string }).workOrderId
          : (event.payload as { requestId: string }).requestId,
        payload: { ...event.payload } as Prisma.InputJsonValue,
        dedupeKey: event.dedupeKey ?? null,
      },
    };
  }

  /**
   * Writes an event that is not part of another mutation (the deadline
   * scanner). Returns false when an identical event already exists, which is
   * how a repeated scan stays a no-op.
   */
  async publish(event: DomainEventInput): Promise<boolean> {
    const prepared = this.prepare(event);

    try {
      await this.prisma.outboxEvent.create({ data: prepared.data });
      this.logger.log(`Stored ${event.type} event for ${prepared.data.aggregateId}.`);
      return true;
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        return false;
      }

      this.logger.error(
        `Could not store the ${event.type} event for ${prepared.data.aggregateId}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
