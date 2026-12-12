import { Module } from '@nestjs/common';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module.js';
import { LocalStorageService } from '../common/storage/local-storage.service.js';
import { STORAGE_SERVICE } from '../common/storage/storage.interface.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [PrismaModule, ActivityLogsModule],
  controllers: [UsersController],
  providers: [
    UsersService,
    // Profile photos use the same storage binding as the request images.
    { provide: STORAGE_SERVICE, useClass: LocalStorageService },
  ],
  exports: [UsersService],
})
export class UsersModule {}
