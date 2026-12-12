import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ACTIVE_WORK_ORDER_STATUSES } from '../common/policies/work-order-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DomainEventsService } from './domain/domain-events.service.js';

export interface DeadlineScanResult {
  approaching: number;
  overdue: number;
}

/**
 * Time is an event source too. This scan looks for work orders whose deadline
 * is inside the warning window or already passed, and publishes ordinary
 * domain events for them, so overdue handling needs no special delivery path.
 *
 * Each event carries a dedupe key built from the work order and its deadline,
 * so repeated scans (or several instances scanning at once) cannot notify
 * anybody twice about the same deadline. Moving a deadline produces a new key
 * and therefore a new warning, which is the desired behaviour.
 */
@Injectable()
export class DeadlineScannerService {
  private readonly logger = new Logger(DeadlineScannerService.name);
  private readonly windowHours: number;
  private readonly batchSize = 200;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventsService,
    configService: ConfigService,
  ) {
    this.windowHours =
      configService.get<number>('NOTIFICATIONS_DEADLINE_WINDOW_HOURS') ?? 24;
  }

  async scan(now: Date = new Date()): Promise<DeadlineScanResult> {
    const windowEnd = new Date(now.getTime() + this.windowHours * 60 * 60 * 1_000);
    const activeStatuses = [...ACTIVE_WORK_ORDER_STATUSES];

    const [approaching, overdue] = await Promise.all([
      this.prisma.workOrder.findMany({
        where: {
          status: { in: activeStatuses },
          technicianId: { not: null },
          deadline: { gt: now, lte: windowEnd },
        },
        select: { id: true, deadline: true },
        orderBy: { deadline: 'asc' },
        take: this.batchSize,
      }),
      this.prisma.workOrder.findMany({
        where: {
          status: { in: activeStatuses },
          deadline: { lt: now },
        },
        select: { id: true, deadline: true },
        orderBy: { deadline: 'asc' },
        take: this.batchSize,
      }),
    ]);

    const approachingPublished = await this.publishAll(
      'work-order.deadline-approaching',
      approaching,
    );
    const overduePublished = await this.publishAll('work-order.overdue', overdue);

    if (approachingPublished || overduePublished) {
      this.logger.log(
        `Deadline scan published ${approachingPublished} approaching and ${overduePublished} overdue events`,
      );
    }

    return { approaching: approachingPublished, overdue: overduePublished };
  }

  private async publishAll(
    type: 'work-order.deadline-approaching' | 'work-order.overdue',
    rows: { id: string; deadline: Date | null }[],
  ): Promise<number> {
    let published = 0;

    for (const row of rows) {
      if (!row.deadline) {
        continue;
      }

      const stored = await this.events.publish({
        type,
        payload: {
          workOrderId: row.id,
          deadline: row.deadline.toISOString(),
        },
        dedupeKey: `${type}:${row.id}:${row.deadline.toISOString()}`,
      });

      if (stored) {
        published += 1;
      }
    }

    return published;
  }
}
