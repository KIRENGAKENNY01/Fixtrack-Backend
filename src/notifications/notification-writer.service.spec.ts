import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NotificationChannel } from '../common/enums/notification-channel.enum.js';
import { NotificationType } from '../common/enums/notification-type.enum.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { StoredDomainEvent } from './domain/notification-events.js';
import { NotificationWriterService } from './notification-writer.service.js';
import { NOTIFICATION_QUEUE } from './queue/notification-queue.interface.js';

const RECIPIENT_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '22222222-2222-4222-8222-222222222222';

const event: StoredDomainEvent = {
  id: EVENT_ID,
  type: 'work-order.assigned',
  aggregateType: 'WorkOrder',
  aggregateId: '33333333-3333-4333-8333-333333333333',
  payload: { workOrderId: '33333333-3333-4333-8333-333333333333' },
  occurredAt: new Date('2026-11-28T08:00:00.000Z'),
};

function createPrismaMock() {
  return {
    notificationPreference: { findUnique: vi.fn() },
    notification: { create: vi.fn() },
  };
}

describe('NotificationWriterService', () => {
  let service: NotificationWriterService;
  let prisma: ReturnType<typeof createPrismaMock>;
  let queue: { enqueue: ReturnType<typeof vi.fn>; registerProcessor: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };

  const build = () =>
    Test.createTestingModule({
      providers: [
        NotificationWriterService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: ConfigService,
          useValue: { get: vi.fn((key: string) => (key === 'NOTIFICATIONS_MAX_ATTEMPTS' ? 5 : undefined)) },
        },
        { provide: NOTIFICATION_QUEUE, useValue: queue },
      ],
    }).compile();

  beforeEach(async () => {
    prisma = createPrismaMock();
    queue = {
      enqueue: vi.fn().mockResolvedValue(undefined),
      registerProcessor: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await build();
    service = module.get(NotificationWriterService);
  });

  it('creates the notification with an in-app and an email delivery', async () => {
    prisma.notificationPreference.findUnique.mockResolvedValue(null);
    prisma.notification.create.mockResolvedValue({
      id: 'notification-1',
      deliveries: [
        { id: 'delivery-in-app', channel: NotificationChannel.IN_APP },
        { id: 'delivery-email', channel: NotificationChannel.EMAIL },
      ],
    });

    const id = await service.write({
      event,
      recipientId: RECIPIENT_ID,
      type: NotificationType.WORK_ORDER_ASSIGNED,
      title: 'New work order assigned',
      message: 'A job was assigned to you.',
      metadata: { workOrderId: 'work-order-1' },
    });

    expect(id).toBe('notification-1');
    expect(prisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          recipientId: RECIPIENT_ID,
          channels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
          // The source event, the recipient and the type: this is what makes a
          // repeated dispatch a no-op instead of a second notification.
          dedupeKey: `${EVENT_ID}:${RECIPIENT_ID}:${NotificationType.WORK_ORDER_ASSIGNED}`,
          deliveries: {
            create: [
              expect.objectContaining({
                channel: NotificationChannel.IN_APP,
                status: 'SENT',
              }),
              expect.objectContaining({
                channel: NotificationChannel.EMAIL,
                status: 'PENDING',
                maxAttempts: 5,
              }),
            ],
          },
        }),
      }),
    );
  });

  it('only queues the channels that need a worker', async () => {
    prisma.notificationPreference.findUnique.mockResolvedValue(null);
    prisma.notification.create.mockResolvedValue({
      id: 'notification-1',
      deliveries: [
        { id: 'delivery-in-app', channel: NotificationChannel.IN_APP },
        { id: 'delivery-email', channel: NotificationChannel.EMAIL },
      ],
    });

    await service.write({
      event,
      recipientId: RECIPIENT_ID,
      type: NotificationType.WORK_ORDER_ASSIGNED,
      title: 'New work order assigned',
      message: 'A job was assigned to you.',
    });

    expect(queue.enqueue).toHaveBeenCalledTimes(1);
    expect(queue.enqueue).toHaveBeenCalledWith('delivery-email');
  });

  it('does not wait for the queue when a durable email delivery has been saved', async () => {
    prisma.notificationPreference.findUnique.mockResolvedValue(null);
    prisma.notification.create.mockResolvedValue({
      id: 'notification-1',
      deliveries: [{ id: 'delivery-email', channel: NotificationChannel.EMAIL }],
    });
    queue.enqueue.mockReturnValue(new Promise<void>(() => undefined));

    await expect(service.write({
      event,
      recipientId: RECIPIENT_ID,
      type: NotificationType.WORK_ORDER_ASSIGNED,
      title: 'New work order assigned',
      message: 'A job was assigned to you.',
    })).resolves.toBe('notification-1');

    expect(queue.enqueue).toHaveBeenCalledWith('delivery-email');
  });

  it('creates nothing when the recipient turned every channel off', async () => {
    prisma.notificationPreference.findUnique.mockResolvedValue({
      inApp: false,
      email: false,
    });

    const id = await service.write({
      event,
      recipientId: RECIPIENT_ID,
      type: NotificationType.WORK_ORDER_OVERDUE,
      title: 'Work order overdue',
      message: 'A job is overdue.',
    });

    expect(id).toBeNull();
    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('honours a preference that keeps only email on', async () => {
    prisma.notificationPreference.findUnique.mockResolvedValue({
      inApp: false,
      email: true,
    });
    prisma.notification.create.mockResolvedValue({
      id: 'notification-2',
      deliveries: [{ id: 'delivery-email', channel: NotificationChannel.EMAIL }],
    });

    await service.write({
      event,
      recipientId: RECIPIENT_ID,
      type: NotificationType.WORK_ORDER_COMPLETED,
      title: 'Work order completed',
      message: 'A job was completed.',
    });

    expect(prisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ channels: [NotificationChannel.EMAIL] }),
      }),
    );
  });

  it('swallows a duplicate instead of notifying twice', async () => {
    prisma.notificationPreference.findUnique.mockResolvedValue(null);
    prisma.notification.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.write({
        event,
        recipientId: RECIPIENT_ID,
        type: NotificationType.WORK_ORDER_ASSIGNED,
        title: 'New work order assigned',
        message: 'A job was assigned to you.',
      }),
    ).resolves.toBeNull();
  });

  it('looks the preference up per recipient and type', async () => {
    prisma.notificationPreference.findUnique.mockResolvedValue(null);
    prisma.notification.create.mockResolvedValue({ id: 'n', deliveries: [] });

    await service.channelsFor(RECIPIENT_ID, NotificationType.WORK_ORDER_ON_HOLD);

    expect(prisma.notificationPreference.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId_type: {
            userId: RECIPIENT_ID,
            type: NotificationType.WORK_ORDER_ON_HOLD,
          },
        },
      }),
    );
  });
});
