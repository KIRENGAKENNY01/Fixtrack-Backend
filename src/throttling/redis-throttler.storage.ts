import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface.js';
import { Redis } from 'ioredis';

export const THROTTLE_REDIS_STORAGE = 'THROTTLE_REDIS_STORAGE';

/**
 * Redis-backed storage for `@nestjs/throttler`.
 *
 * The Lua script is the one used by the community `@nest-lab/throttler-storage-redis`
 * adapter (wyattjoh's implementation): it atomically increments the hit counter,
 * sets the TTL on first hit, and manages a separate block key. Keeping it in
 * one script makes the counter and the block update consistent across instances.
 *
 * ioredis parses `rediss://` URLs and enables TLS automatically, so Upstash
 * connections work without extra options. `lazyConnect` keeps a bad URL from
 * opening a socket during application startup; the first request triggers the
 * connection and surfaces the error there.
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly redis: Redis;

  private readonly script = `
    local hitKey = KEYS[1]
    local blockKey = KEYS[2]
    local throttlerName = ARGV[1]
    local ttl = tonumber(ARGV[2])
    local limit = tonumber(ARGV[3])
    local blockDuration = tonumber(ARGV[4])

    local totalHits = redis.call('INCR', hitKey)
    local timeToExpire = redis.call('PTTL', hitKey)

    if timeToExpire <= 0 then
      redis.call('PEXPIRE', hitKey, ttl)
      timeToExpire = ttl
    end

    local isBlocked = redis.call('GET', blockKey)
    local timeToBlockExpire = 0

    if isBlocked then
      timeToBlockExpire = redis.call('PTTL', blockKey)
    elseif totalHits > limit then
      redis.call('SET', blockKey, 1, 'PX', blockDuration)
      isBlocked = '1'
      timeToBlockExpire = blockDuration
    end

    if isBlocked and timeToBlockExpire <= 0 then
      redis.call('DEL', blockKey)
      redis.call('SET', hitKey, 1, 'PX', ttl)
      totalHits = 1
      timeToExpire = ttl
      isBlocked = false
    end

    return { totalHits, timeToExpire, isBlocked and 1 or 0, timeToBlockExpire }
  `
    .replace(/^\s+/gm, '')
    .trim();

  constructor(redisUrl: string) {
    this.redis = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 3,
    });
    this.redis.on('error', (error: Error) => {
      this.logger.error(`Redis throttler connection error: ${error.message}`);
    });
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const hitKey = `{${key}:${throttlerName}}:hits`;
    const blockKey = `{${key}:${throttlerName}}:blocked`;

    const results = (await this.redis.call(
      'eval',
      this.script,
      2,
      hitKey,
      blockKey,
      throttlerName,
      ttl,
      limit,
      blockDuration,
    )) as number[];

    if (!Array.isArray(results)) {
      throw new TypeError(`Expected Redis eval to return an array, got ${results}`);
    }

    const [totalHits, timeToExpire, isBlocked, timeToBlockExpire] = results;

    if (
      typeof totalHits !== 'number' ||
      typeof timeToExpire !== 'number' ||
      typeof isBlocked !== 'number' ||
      typeof timeToBlockExpire !== 'number'
    ) {
      throw new TypeError('Unexpected Redis throttler response shape');
    }

    return {
      totalHits,
      timeToExpire: Math.ceil(timeToExpire / 1000),
      isBlocked: isBlocked === 1,
      timeToBlockExpire: Math.ceil(timeToBlockExpire / 1000),
    };
  }

  onModuleDestroy(): void {
    this.redis.disconnect();
  }
}