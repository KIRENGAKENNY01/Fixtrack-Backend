import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrapNotificationWorker() {
  if (process.env.NOTIFICATIONS_QUEUE_DRIVER && process.env.NOTIFICATIONS_QUEUE_DRIVER !== 'bullmq') {
    throw new Error('The dedicated notification worker requires NOTIFICATIONS_QUEUE_DRIVER=bullmq');
  }

  process.env.NOTIFICATIONS_QUEUE_DRIVER = 'bullmq';
  process.env.NOTIFICATIONS_WORKER_ENABLED = 'true';

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: new ConsoleLogger({ json: true }),
    bufferLogs: true,
  });
  app.enableShutdownHooks();
  new Logger('NotificationWorker').log('BullMQ notification worker started');
}

await bootstrapNotificationWorker();
