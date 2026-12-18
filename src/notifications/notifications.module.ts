import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DeadlineScannerService } from './deadline-scanner.service.js';
import { DomainEventsService } from './domain/domain-events.service.js';
import { EmailModule } from './email/email.module.js';
import { MaintenanceRequestNotificationHandler } from './handlers/maintenance-request-notification.handler.js';
import { NotificationDispatcher } from './handlers/notification-dispatcher.service.js';
import { NOTIFICATION_HANDLERS } from './handlers/notification-handler.interface.js';
import { WorkOrderNotificationHandler } from './handlers/work-order-notification.handler.js';
import { NotificationPreferencesController } from './notification-preferences.controller.js';
import { NotificationPreferencesService } from './notification-preferences.service.js';
import { NotificationSchedulerService } from './notification-scheduler.service.js';
import { NotificationWriterService } from './notification-writer.service.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { OutboxDispatcher } from './outbox.dispatcher.js';
import { NotificationDeliveryProcessor } from './queue/notification-delivery.processor.js';
import { NotificationDeliverySweeper } from './queue/notification-delivery.sweeper.js';
import { notificationQueueProvider } from './queue/notification-queue.provider.js';

@Module({
  imports: [PrismaModule, EmailModule],
  controllers: [NotificationsController, NotificationPreferencesController],
  providers: [
    NotificationsService,
    NotificationPreferencesService,

    // Write side: business modules store an event, nothing more.
    DomainEventsService,

    // Read side: events become notifications addressed to one person.
    NotificationWriterService,
    WorkOrderNotificationHandler,
    MaintenanceRequestNotificationHandler,
    {
      provide: NOTIFICATION_HANDLERS,
      inject: [
        WorkOrderNotificationHandler,
        MaintenanceRequestNotificationHandler,
      ],
      // An SMS or push handler is one more entry here.
      useFactory: (
        workOrders: WorkOrderNotificationHandler,
        requests: MaintenanceRequestNotificationHandler,
      ) => [workOrders, requests],
    },
    NotificationDispatcher,
    OutboxDispatcher,

    // Delivery: a channel-agnostic queue in front of the email provider.
    notificationQueueProvider,
    NotificationDeliveryProcessor,
    NotificationDeliverySweeper,

    // Time-driven work: deadlines, and the loops that drain the outbox.
    DeadlineScannerService,
    NotificationSchedulerService,
  ],
  exports: [DomainEventsService, NotificationsService],
})
export class NotificationsModule {}
