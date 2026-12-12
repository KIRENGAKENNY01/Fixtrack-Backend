import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullMqNotificationQueue } from './bullmq-notification.queue.js';
import { InlineNotificationQueue } from './inline-notification.queue.js';
import {
  NOTIFICATION_QUEUE,
  type NotificationQueue,
} from './notification-queue.interface.js';

/**
 * Picks the queue driver.
 *
 * With a Redis URL or host configuration, BullMQ is used. Without it the inline driver runs the
 * same processor on the event loop, which keeps local development and the test
 * suite working with no Redis while preserving the delivery guarantees the
 * delivery rows provide.
 */
export function createNotificationQueue(
  configService: ConfigService,
): NotificationQueue {
  const redisUrl = configService.get<string>('REDIS_URL');
  const redisHost = configService.get<string>('REDIS_HOST');
  const hasRedis = Boolean(redisUrl || redisHost);
  const driver =
    configService.get<string>('NOTIFICATIONS_QUEUE_DRIVER') ??
    (hasRedis ? 'bullmq' : 'inline');

  if (driver === 'bullmq') {
    if (!hasRedis) {
      throw new Error(
        'NOTIFICATIONS_QUEUE_DRIVER=bullmq requires REDIS_URL or REDIS_HOST/REDIS_PORT configuration',
      );
    }

    return new BullMqNotificationQueue(configService);
  }

  if (driver !== 'inline') {
    throw new Error(
      `Unknown NOTIFICATIONS_QUEUE_DRIVER "${driver}"; use "bullmq" or "inline"`,
    );
  }

  return new InlineNotificationQueue();
}

export const notificationQueueProvider: Provider = {
  provide: NOTIFICATION_QUEUE,
  inject: [ConfigService],
  useFactory: createNotificationQueue,
};
