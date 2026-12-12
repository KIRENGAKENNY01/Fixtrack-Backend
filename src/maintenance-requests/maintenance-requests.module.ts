import { Module } from '@nestjs/common';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module.js';
import { LocalStorageService } from '../common/storage/local-storage.service.js';
import { STORAGE_SERVICE } from '../common/storage/storage.interface.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { MaintenanceRequestsController } from './maintenance-requests.controller.js';
import { MaintenanceRequestsService } from './maintenance-requests.service.js';

@Module({
  imports: [PrismaModule, NotificationsModule, ActivityLogsModule],
  controllers: [MaintenanceRequestsController],
  providers: [
    MaintenanceRequestsService,
    // Swap this binding for an S3/GCS provider without touching the service.
    { provide: STORAGE_SERVICE, useClass: LocalStorageService },
  ],
  exports: [MaintenanceRequestsService],
})
export class MaintenanceRequestsModule {}
