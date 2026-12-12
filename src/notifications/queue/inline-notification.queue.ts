import { Logger } from '@nestjs/common';
import type {
  NotificationJobHandler,
  NotificationQueue,
} from './notification-queue.interface.js';

/**
 * In-process driver for development, tests and single-node deployments that
 * have no Redis. It runs the same processor as BullMQ, just a tick later on the
 * event loop, and keeps the same guarantees: the request returns immediately,
 * retries come from the delivery row, and a crash is recovered by the sweeper.
 */
export class InlineNotificationQueue implements NotificationQueue {
  readonly driver = 'inline' as const;

  private readonly logger = new Logger(InlineNotificationQueue.name);
  private readonly inFlight = new Set<string>();
  private handler?: NotificationJobHandler;

  registerProcessor(handler: NotificationJobHandler): void {
    this.handler = handler;
  }

  async enqueue(deliveryId: string): Promise<void> {
    if (!this.handler || this.inFlight.has(deliveryId)) {
      return;
    }

    const handler = this.handler;
    this.inFlight.add(deliveryId);

    setImmediate(() => {
      handler(deliveryId)
        .catch((error: unknown) => {
          this.logger.error(
            `Inline delivery ${deliveryId} failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        })
        .finally(() => this.inFlight.delete(deliveryId));
    });
  }

  async close(): Promise<void> {
    this.inFlight.clear();
  }
}
