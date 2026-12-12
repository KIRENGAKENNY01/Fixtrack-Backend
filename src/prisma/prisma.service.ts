import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(configService: ConfigService) {
    super({
      adapter: new PrismaPg({
        connectionString: configService.getOrThrow<string>('DATABASE_URL'),
        max: configService.get<number>('DATABASE_POOL_MAX', 5),
        connectionTimeoutMillis: configService.get<number>(
          'DATABASE_POOL_CONNECTION_TIMEOUT_MS',
          5000,
        ),
        idleTimeoutMillis: configService.get<number>(
          'DATABASE_POOL_IDLE_TIMEOUT_MS',
          30000,
        ),
      }),
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
