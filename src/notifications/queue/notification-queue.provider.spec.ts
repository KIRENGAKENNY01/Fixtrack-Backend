import type { ConfigService } from '@nestjs/config';
import { BullMqNotificationQueue } from './bullmq-notification.queue.js';
import { InlineNotificationQueue } from './inline-notification.queue.js';
import { createNotificationQueue } from './notification-queue.provider.js';

function config(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => values[key],
    getOrThrow: (key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`${key} is missing`);
      return value;
    },
  } as unknown as ConfigService;
}

describe('createNotificationQueue', () => {
  it('falls back to the in-process driver when Redis is not configured', () => {
    const queue = createNotificationQueue(config({}));

    expect(queue).toBeInstanceOf(InlineNotificationQueue);
    expect(queue.driver).toBe('inline');
  });

  it('uses BullMQ as soon as REDIS_URL is set', async () => {
    const queue = createNotificationQueue(
      config({ REDIS_URL: 'redis://127.0.0.1:6379' }),
    );

    expect(queue).toBeInstanceOf(BullMqNotificationQueue);
    expect(queue.driver).toBe('bullmq');

    // The clients connect lazily, so nothing was opened; closing keeps the
    // test from leaving a handle behind.
    await queue.close();
  });

  it('uses BullMQ with split TCP Redis settings', async () => {
    const queue = createNotificationQueue(config({ REDIS_HOST: 'example.upstash.io' }));
    expect(queue).toBeInstanceOf(BullMqNotificationQueue);
    await queue.close();
  });

  it('lets the driver be chosen explicitly', () => {
    expect(
      createNotificationQueue(
        config({
          REDIS_URL: 'redis://127.0.0.1:6379',
          NOTIFICATIONS_QUEUE_DRIVER: 'inline',
        }),
      ),
    ).toBeInstanceOf(InlineNotificationQueue);
  });

  it('fails fast when BullMQ is requested without Redis settings', () => {
    expect(() =>
      createNotificationQueue(config({ NOTIFICATIONS_QUEUE_DRIVER: 'bullmq' })),
    ).toThrow(/REDIS_URL or REDIS_HOST/);
  });

  it('rejects an unknown driver instead of guessing', () => {
    expect(() =>
      createNotificationQueue(config({ NOTIFICATIONS_QUEUE_DRIVER: 'kafka' })),
    ).toThrow(/Unknown NOTIFICATIONS_QUEUE_DRIVER/);
  });
});
