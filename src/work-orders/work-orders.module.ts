import { Module } from '@nestjs/common';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module.js';
import { LocalStorageService } from '../common/storage/local-storage.service.js';
import { STORAGE_SERVICE } from '../common/storage/storage.interface.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WorkOrdersController } from './work-orders.controller.js';
import { WorkOrdersService } from './work-orders.service.js';

@Module({
  imports: [PrismaModule, NotificationsModule, ActivityLogsModule],
  controllers: [WorkOrdersController],
  providers: [
    WorkOrdersService,
    // The same local provider as maintenance images; swap both for S3/GCS.
    { provide: STORAGE_SERVICE, useClass: LocalStorageService },
  ],
  exports: [WorkOrdersService],
})
export class WorkOrdersModule {}
