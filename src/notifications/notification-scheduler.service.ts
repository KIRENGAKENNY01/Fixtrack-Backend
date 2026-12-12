import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeadlineScannerService } from './deadline-scanner.service.js';
import { OutboxDispatcher } from './outbox.dispatcher.js';
import { NotificationDeliverySweeper } from './queue/notification-delivery.sweeper.js';

/**
 * Drives the two database-backed loops: draining the outbox and its delivery
 * queue, and scanning deadlines.
 *
 * A single interval per loop is enough because every step is idempotent and
 * claims its rows conditionally, so running this in several instances is safe.
 * A dedicated scheduler (BullMQ repeatable jobs) is the natural next step once
 * the deadline scan grows beyond two queries.
 */
@Injectable()
export class NotificationSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationSchedulerService.name);
  private readonly enabled: boolean;
  private readonly pollIntervalMs: number;
  private readonly deadlineIntervalMs: number;
  private readonly timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly outboxDispatcher: OutboxDispatcher,
    private readonly deliverySweeper: NotificationDeliverySweeper,
    private readonly deadlineScanner: DeadlineScannerService,
  ) {
    this.enabled = configService.get<boolean>('NOTIFICATIONS_SCHEDULER_ENABLED') ?? true;
    this.pollIntervalMs =
      configService.get<number>('NOTIFICATIONS_POLL_INTERVAL_MS') ?? 5_000;
    this.deadlineIntervalMs =
      configService.get<number>('NOTIFICATIONS_DEADLINE_SCAN_INTERVAL_MS') ?? 600_000;
  }

  onModuleInit(): void {
    if (!this.enabled) {
      this.logger.log('Notification scheduler is disabled by configuration');
      return;
    }

    // Catch up on anything written while the process was down.
    void this.tick();
    void this.scanDeadlines();

    this.timers.push(
      setInterval(() => void this.tick(), this.pollIntervalMs).unref(),
      setInterval(() => void this.scanDeadlines(), this.deadlineIntervalMs).unref(),
    );
  }

  onModuleDestroy(): void {
    for (const timer of this.timers) {
      clearInterval(timer);
    }
    this.timers.length = 0;
  }

  /** One pass over the outbox and the due deliveries. */
  async tick(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;

    try {
      await this.outboxDispatcher.dispatchPending();
      await this.deliverySweeper.sweep();
    } catch (error) {
      // A transient database error must not stop the loop: the next tick
      // retries, and nothing was marked as done.
      this.logger.error(
        `Notification tick failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.running = false;
    }
  }

  async scanDeadlines(): Promise<void> {
    try {
      await this.deadlineScanner.scan();
    } catch (error) {
      this.logger.error(
        `Deadline scan failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
