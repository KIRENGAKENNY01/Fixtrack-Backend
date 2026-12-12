import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

/**
 * Account-based failed-login tracking on top of the same Upstash instance used
 * by the throttler, but with its own key namespace (`fixtrack:auth:failed-login:`)
 * so the two counters never collide.
 *
 * The counter is incremented with a single atomic Lua script that also sets the
 * TTL on the first hit, which keeps the 15-minute window correct under
 * concurrent requests. Accounts are never permanently locked: the key simply
 * expires after the window.
 */
@Injectable()
export class FailedLoginTracker implements OnModuleDestroy {
  private readonly logger = new Logger(FailedLoginTracker.name);
  private readonly prefix = 'fixtrack:auth:failed-login:';
  private readonly maxAttempts = 5;
  private readonly windowSeconds = 15 * 60;
  private redis?: Redis;

  private readonly script = `
    local count = redis.call('INCR', KEYS[1])
    if count == 1 then
      redis.call('EXPIRE', KEYS[1], ARGV[1])
    end
    return count
  `
    .replace(/^\s+/gm, '')
    .trim();

  constructor(private readonly configService: ConfigService) {}

  private client(): Redis | null {
    if (this.redis) {
      return this.redis;
    }

    const redisUrl = this.configService.get<string>('REDIS_URL');
    if (!redisUrl) {
      return null;
    }

    this.redis = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 3,
    });
    this.redis.on('error', (error: Error) => {
      this.logger.error(`Failed-login tracker Redis error: ${error.message}`);
    });

    return this.redis;
  }

  private key(email: string): string {
    return `${this.prefix}${email.trim().toLowerCase()}`;
  }

  async isLocked(email: string): Promise<boolean> {
    const client = this.client();
    if (!client) {
      return false;
    }

    try {
      const value = await client.get(this.key(email));
      return Number(value ?? 0) >= this.maxAttempts;
    } catch (error) {
      this.logger.warn(
        `Could not read failed-login counter: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  async recordFailure(email: string): Promise<void> {
    const client = this.client();
    if (!client) {
      return;
    }

    try {
      await client.eval(
        this.script,
        1,
        this.key(email),
        this.windowSeconds,
      );
    } catch (error) {
      this.logger.warn(
        `Could not record failed login: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async reset(email: string): Promise<void> {
    const client = this.client();
    if (!client) {
      return;
    }

    try {
      await client.del(this.key(email));
    } catch (error) {
      this.logger.warn(
        `Could not reset failed-login counter: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  onModuleDestroy(): void {
    this.redis?.disconnect();
  }
}