import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NotificationChannel } from '../../common/enums/notification-channel.enum.js';
import { NotificationType } from '../../common/enums/notification-type.enum.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { EMAIL_SERVICE } from '../email/email.interface.js';
import {
  NotificationDeliveryProcessor,
  retryDelayMs,
} from './notification-delivery.processor.js';
import { NOTIFICATION_QUEUE } from './notification-queue.interface.js';

const DELIVERY_ID = '11111111-1111-4111-8111-111111111111';
const BASE_DELAY = 30_000;
const NOW = new Date('2026-11-28T10:00:00.000Z');

function buildDelivery(overrides: Record<string, unknown> = {}) {
  return {
    id: DELIVERY_ID,
    channel: NotificationChannel.EMAIL,
    status: 'PENDING',
    attempts: 0,
    maxAttempts: 5,
    notification: {
      type: NotificationType.WORK_ORDER_ASSIGNED,
      title: 'New work order assigned',
      message: 'A job at <Maple Tower> was assigned to you.',
      metadata: { actionPath: '/work-orders/abc' },
      recipient: { firstName: 'Thabo', email: 'tech@fixtrack.test' },
    },
    ...overrides,
  };
}

function createPrismaMock() {
  return {
    notificationDelivery: {
      findUnique: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({}),
    },
  };
}

describe('NotificationDeliveryProcessor', () => {
  let processor: NotificationDeliveryProcessor;
  let prisma: ReturnType<typeof createPrismaMock>;
  let email: {
    configured: boolean;
    send: ReturnType<typeof vi.fn>;
  };
  let queue: {
    enqueue: ReturnType<typeof vi.fn>;
    registerProcessor: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    prisma = createPrismaMock();
    email = { configured: true, send: vi.fn().mockResolvedValue({ status: 'sent' }) };
    queue = {
      enqueue: vi.fn().mockResolvedValue(undefined),
      registerProcessor: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationDeliveryProcessor,
        { provide: PrismaService, useValue: prisma },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn((key: string) => {
              if (key === 'NOTIFICATIONS_RETRY_BASE_DELAY_MS') return BASE_DELAY;
              if (key === 'FRONTEND_URL') return 'https://fixtrack.test';
              return undefined;
            }),
          },
        },
        { provide: EMAIL_SERVICE, useValue: email },
        { provide: NOTIFICATION_QUEUE, useValue: queue },
      ],
    }).compile();

    processor = module.get(NotificationDeliveryProcessor);
  });

  it('registers itself with the queue on startup', () => {
    processor.onModuleInit();

    expect(queue.registerProcessor).toHaveBeenCalledWith(expect.any(Function));
  });

  it('sends the email and marks the delivery SENT', async () => {
    prisma.notificationDelivery.findUnique.mockResolvedValue(buildDelivery());

    await processor.process(DELIVERY_ID, NOW);

    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith({
      where: { id: DELIVERY_ID, status: 'PENDING' },
      data: { status: 'PROCESSING', attempts: { increment: 1 }, lastAttemptAt: NOW },
    });
    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'tech@fixtrack.test',
        subject: '[FixTrack] New work order assigned',
        // The message is escaped, so a title with angle brackets cannot inject
        // markup into the email.
        html: expect.stringContaining('&lt;Maple Tower&gt;'),
      }),
    );
    expect(prisma.notificationDelivery.update).toHaveBeenCalledWith({
      where: { id: DELIVERY_ID },
      data: {
        status: 'SENT',
        lastError: null,
        sentAt: expect.any(Date),
      },
    });
  });

  it('builds the email link from the public origin and the stored path', async () => {
    prisma.notificationDelivery.findUnique.mockResolvedValue(buildDelivery());

    await processor.process(DELIVERY_ID, NOW);

    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        html: expect.stringContaining('https://fixtrack.test/work-orders/abc'),
      }),
    );
  });

  it('does not send anything for an in-app delivery', async () => {
    prisma.notificationDelivery.findUnique.mockResolvedValue(
      buildDelivery({ channel: NotificationChannel.IN_APP }),
    );

    await processor.process(DELIVERY_ID, NOW);

    expect(email.send).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'SENT' }) }),
    );
  });

  it('skips email when no transport is configured, without retrying', async () => {
    email.configured = false;
    prisma.notificationDelivery.findUnique.mockResolvedValue(buildDelivery());

    await processor.process(DELIVERY_ID, NOW);

    expect(email.send).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.update).toHaveBeenCalledWith({
      where: { id: DELIVERY_ID },
      data: { status: 'SKIPPED', lastError: 'Email provider is not configured', sentAt: null },
    });
  });

  it('reschedules a failed attempt with exponential backoff', async () => {
    email.send.mockRejectedValue(new Error('SMTP 451: try again later'));
    prisma.notificationDelivery.findUnique.mockResolvedValue(
      buildDelivery({ attempts: 1 }),
    );

    await processor.process(DELIVERY_ID, NOW);

    expect(prisma.notificationDelivery.update).toHaveBeenCalledWith({
      where: { id: DELIVERY_ID },
      data: {
        status: 'PENDING',
        lastError: 'SMTP 451: try again later',
        nextAttemptAt: new Date(NOW.getTime() + BASE_DELAY * 2),
      },
    });
  });

  it('gives up after the last attempt and records the reason', async () => {
    email.send.mockRejectedValue(new Error('connection refused'));
    prisma.notificationDelivery.findUnique.mockResolvedValue(
      buildDelivery({ attempts: 4, maxAttempts: 5 }),
    );

    await processor.process(DELIVERY_ID, NOW);

    expect(prisma.notificationDelivery.update).toHaveBeenCalledWith({
      where: { id: DELIVERY_ID },
      data: { status: 'FAILED', lastError: 'connection refused', sentAt: null },
    });
  });

  it('does nothing when another worker already claimed the delivery', async () => {
    prisma.notificationDelivery.findUnique.mockResolvedValue(buildDelivery());
    prisma.notificationDelivery.updateMany.mockResolvedValue({ count: 0 });

    await processor.process(DELIVERY_ID, NOW);

    expect(email.send).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.update).not.toHaveBeenCalled();
  });

  it('ignores a delivery that is already sent', async () => {
    prisma.notificationDelivery.findUnique.mockResolvedValue(
      buildDelivery({ status: 'SENT' }),
    );

    await processor.process(DELIVERY_ID, NOW);

    expect(prisma.notificationDelivery.updateMany).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
  });
});

describe('retryDelayMs', () => {
  it('doubles from the base delay and stops at an hour', () => {
    expect(retryDelayMs(1, BASE_DELAY)).toBe(BASE_DELAY);
    expect(retryDelayMs(2, BASE_DELAY)).toBe(BASE_DELAY * 2);
    expect(retryDelayMs(3, BASE_DELAY)).toBe(BASE_DELAY * 4);
    expect(retryDelayMs(20, BASE_DELAY)).toBe(60 * 60 * 1_000);
  });
});
