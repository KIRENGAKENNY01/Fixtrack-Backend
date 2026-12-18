import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { createObserveModule } from '@nestjs/observe';
import { ActivityLogsModule } from './activity-logs/activity-logs.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard.js';
import { RolesGuard } from './auth/guards/roles.guard.js';
import { BuildingsModule } from './buildings/buildings.module.js';
import { validateEnvironment } from './config/env.validation.js';
import { MaintenanceRequestsModule } from './maintenance-requests/maintenance-requests.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ThrottlingModule } from './throttling/throttling.module.js';
import { UsersModule } from './users/users.module.js';
import { WorkOrdersModule } from './work-orders/work-orders.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Validated once at startup: a missing DATABASE_URL or a short JWT secret
    // stops the application instead of failing on the first request.
    ConfigModule.forRoot({
      // Neon CLI writes the pooled DATABASE_URL at the repository root. Prefer
      // it for local API runtime, while keeping Backend/.env as the fallback.
      envFilePath: ['../.env.local', '.env'],
      isGlobal: true,
      cache: true,
      validate: validateEnvironment,
    }),
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'fixtrack-api',
    }),
    PrismaModule,
    // AuthModule registers the Passport JWT strategy the global guard uses.
    AuthModule,
    ThrottlingModule,
    BuildingsModule,
    UsersModule,
    MaintenanceRequestsModule,
    WorkOrdersModule,
    NotificationsModule,
    AnalyticsModule,
    ActivityLogsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Every route is authenticated and role-checked by default;
    //  @Public() opts individual routes out of authentication.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
