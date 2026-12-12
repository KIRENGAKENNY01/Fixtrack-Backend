import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import {
  THROTTLE_REDIS_STORAGE,
  RedisThrottlerStorage,
} from './redis-throttler.storage.js';
import { ThrottlerRedisStorageModule } from './throttler-redis-storage.module.js';

@Module({
  imports: [
    ThrottlerRedisStorageModule,
    ThrottlerModule.forRootAsync({
      imports: [ThrottlerRedisStorageModule],
      inject: [THROTTLE_REDIS_STORAGE],
      useFactory: (storage: RedisThrottlerStorage | undefined) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: 100 }],
        storage,
      }),
    }),
  ],
  providers: [
    ThrottlerGuard,
    { provide: APP_GUARD, useExisting: ThrottlerGuard },
  ],
  exports: [ThrottlerModule],
})
export class ThrottlingModule {}