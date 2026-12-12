import { Logger } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import type { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type {
  NotificationJobHandler,
  NotificationQueue,
} from './notification-queue.interface.js';

export const NOTIFICATION_QUEUE_NAME = 'notifications';

/**
 * Redis-backed driver.
 *
 * BullMQ is used as a latency accelerator, not as the source of truth: a job
 * holds only the delivery id, and the retry schedule lives on the delivery row
 * (see NotificationDeliveryProcessor). That is why the job itself is created
 * with `attempts: 1` — a lost job is re-created by the sweeper, and a failed
 * job is retried on the schedule the database holds, so a Redis restart cannot
 * silently drop a notification.
 *
 * Connections are constructed explicitly instead of passing options: BullMQ
 * cannot load its optional ioredis import from a native ESM process, so the
 * client has to be handed over already built. `lazyConnect` keeps a
 * misconfigured URL from opening a socket during application startup.
 */
export class BullMqNotificationQueue implements NotificationQueue {
  readonly driver = 'bullmq' as const;

  private readonly logger = new Logger(BullMqNotificationQueue.name);
  private readonly redisUrl?: string;
  private readonly redisHost?: string;
  private readonly redisPort: number;
  private readonly redisUsername?: string;
  private readonly redisPassword?: string;
  private readonly redisTls: boolean;
  private readonly concurrency: number;
  private readonly enqueueTimeoutMs: number;
  private readonly queueClient: Redis;
  private readonly queue: Queue;
  private workerClient?: Redis;
  private worker?: Worker;
  private queueUnavailable = false;
  private workerUnavailable = false;

  constructor(configService: ConfigService) {
    this.redisUrl = configService.get<string>('REDIS_URL');
    this.redisHost = configService.get<string>('REDIS_HOST');
    this.redisPort = configService.get<number>('REDIS_PORT') ?? 6379;
    this.redisUsername = configService.get<string>('REDIS_USERNAME');
    this.redisPassword = configService.get<string>('REDIS_PASSWORD');
    this.redisTls = configService.get<boolean>('REDIS_TLS') ?? false;
    if (!this.redisUrl && !this.redisHost) {
      throw new Error('BullMQ notification queue requires REDIS_URL or REDIS_HOST');
    }
    this.concurrency = configService.get<number>('NOTIFICATIONS_WORKER_CONCURRENCY') ?? 5;
    this.enqueueTimeoutMs = configService.get<number>('NOTIFICATIONS_ENQUEUE_TIMEOUT_MS') ?? 2_000;
    this.queueClient = this.createClient();
    this.queue = new Queue(NOTIFICATION_QUEUE_NAME, {
      connection: this.queueClient,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: { age: 7 * 24 * 60 * 60, count: 500 },
        removeOnFail: { age: 30 * 24 * 60 * 60, count: 500 },
      },
    });
    this.queueClient.on('error', () => {
      if (!this.queueUnavailable) {
        this.queueUnavailable = true;
        this.logger.warn('Notification queue Redis connection is unavailable; PostgreSQL delivery rows remain queued for recovery.');
      }
    });
    this.queueClient.on('ready', () => {
      this.logger.log('Notification queue Redis connection is ready');
      this.queueUnavailable = false;
    });
    this.queue.on('error', () => {
      if (!this.queueUnavailable) {
        this.queueUnavailable = true;
        this.logger.warn('Notification queue is temporarily unavailable; pending deliveries will be retried by the database sweeper.');
      }
    });
  }

  registerProcessor(handler: NotificationJobHandler): void {
    // A worker blocks on BRPOP, so it needs its own connection.
    this.workerClient = this.createClient();
    this.worker = new Worker(
      NOTIFICATION_QUEUE_NAME,
      async (job) => {
        const deliveryId = (job.data as { deliveryId?: string }).deliveryId;

        if (!deliveryId) {
          throw new Error('A notification job without a deliveryId cannot be processed');
        }

        await handler(deliveryId);
      },
      { connection: this.workerClient, concurrency: this.concurrency },
    );

    this.worker.on('failed', (job, error) => {
      this.logger.warn(
        `Notification job ${job?.id ?? 'unknown'} failed (${error.name}); PostgreSQL controls its retry schedule.`,
      );
    });
    this.worker.on('error', () => {
      if (!this.workerUnavailable) {
        this.workerUnavailable = true;
        this.logger.warn('Notification worker Redis connection is unavailable; it will reconnect and resume queued work.');
      }
    });
    this.workerClient.on('error', () => {
      if (!this.workerUnavailable) {
        this.workerUnavailable = true;
        this.logger.warn('Notification worker Redis connection is unavailable; it will reconnect automatically.');
      }
    });
    this.workerClient.on('ready', () => {
      this.logger.log('Notification worker Redis connection is ready');
      this.workerUnavailable = false;
    });
  }

  async enqueue(deliveryId: string): Promise<void> {
    try {
      const enqueue = this.enqueueIdempotently(deliveryId);
      let timeout: NodeJS.Timeout | undefined;
      await Promise.race([
        enqueue,
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, this.enqueueTimeoutMs).unref();
        }),
      ]);
      if (timeout) clearTimeout(timeout);
    } catch (error) {
      // Redis being unreachable must not fail the HTTP request; the sweeper
      // will hand the delivery over again once Redis is back.
      this.logger.warn(
        `Could not enqueue delivery ${deliveryId} (${error instanceof Error ? error.name : 'RedisError'}); the database sweeper will retry.`,
      );
    }
  }

  async close(): Promise<void> {
    await this.worker?.close();
    await this.queue.close();
    this.workerClient?.disconnect();
    this.queueClient.disconnect();
  }

  private createClient(): Redis {
    const options = {
      // BullMQ requires commands to keep retrying instead of timing out.
      maxRetriesPerRequest: null,
      lazyConnect: true,
    } as const;

    if (this.redisUrl) {
      return new Redis(this.redisUrl, options);
    }

    return new Redis({
      host: this.redisHost,
      port: this.redisPort,
      ...(this.redisUsername ? { username: this.redisUsername } : {}),
      ...(this.redisPassword ? { password: this.redisPassword } : {}),
      ...(this.redisTls ? { tls: {} } : {}),
      ...options,
    });
  }

  private async enqueueIdempotently(deliveryId: string): Promise<void> {
    const existing = await this.queue.getJob(deliveryId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'failed') {
        // Reuse the stable id and retained failed job. This is safe because
        // delivery processing claims the PostgreSQL row conditionally.
        await existing.retry('failed');
        return;
      }
      if (state === 'completed') {
        // A stale or inconsistent delivery row can become due after its job
        // completed; clear only that completed job so the database can recover.
        await existing.remove();
      } else {
        // Waiting, active and delayed jobs already represent this delivery.
        return;
      }
    }

    await this.queue.add('deliver', { deliveryId }, { jobId: deliveryId, attempts: 1 });
  }
}
