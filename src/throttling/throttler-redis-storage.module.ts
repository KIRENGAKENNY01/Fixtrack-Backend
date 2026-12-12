import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisThrottlerStorage, THROTTLE_REDIS_STORAGE } from './redis-throttler.storage.js';

@Module({
  providers: [
    {
      provide: THROTTLE_REDIS_STORAGE,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const nodeEnv = configService.get<string>('NODE_ENV') ?? 'development';
        const redisUrl = configService.get<string>('REDIS_URL');

        if (nodeEnv === 'production' && !redisUrl) {
          throw new Error(
            'REDIS_URL is required in production for shared rate limiting',
          );
        }

        return redisUrl ? new RedisThrottlerStorage(redisUrl) : undefined;
      },
    },
  ],
  exports: [THROTTLE_REDIS_STORAGE],
})
export class ThrottlerRedisStorageModule {}