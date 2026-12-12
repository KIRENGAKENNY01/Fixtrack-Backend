import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ActivityLogsController } from './activity-logs.controller.js';
import { ActivityLogsService } from './activity-logs.service.js';
import { AuditLogService } from './audit-log.service.js';

/**
 * The audit trail. `AuditLogService` is exported so the domain modules
 * (users, buildings, maintenance requests, work orders, auth) can record their
 * own operations inside the same transaction.
 */
@Module({
  imports: [PrismaModule],
  controllers: [ActivityLogsController],
  providers: [ActivityLogsService, AuditLogService],
  exports: [AuditLogService, ActivityLogsService],
})
export class ActivityLogsModule {}
