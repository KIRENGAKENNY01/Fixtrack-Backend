import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationDeliverySweeper } from './notification-delivery.sweeper.js';
import { NOTIFICATION_QUEUE } from './notification-queue.interface.js';

const NOW = new Date('2026-11-28T10:00:00.000Z');

function createPrismaMock() {
  return {
    notificationDelivery: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
}

describe('NotificationDeliverySweeper', () => {
  let sweeper: NotificationDeliverySweeper;
  let prisma: ReturnType<typeof createPrismaMock>;
  let queue: {
    enqueue: ReturnType<typeof vi.fn>;
    registerProcessor: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    prisma = createPrismaMock();
    queue = {
      enqueue: vi.fn().mockResolvedValue(undefined),
      registerProcessor: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationDeliverySweeper,
        { provide: PrismaService, useValue: prisma },
        { provide: NOTIFICATION_QUEUE, useValue: queue },
      ],
    }).compile();

    sweeper = module.get(NotificationDeliverySweeper);
  });

  it('re-enqueues every delivery whose retry is due', async () => {
    prisma.notificationDelivery.findMany.mockResolvedValue([
      { id: 'delivery-1' },
      { id: 'delivery-2' },
    ]);

    await expect(sweeper.sweep(NOW)).resolves.toBe(2);

    expect(prisma.notificationDelivery.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'PENDING', nextAttemptAt: { lte: NOW } },
        take: 50,
      }),
    );
    expect(queue.enqueue).toHaveBeenCalledWith('delivery-1');
    expect(queue.enqueue).toHaveBeenCalledWith('delivery-2');
  });

  it('returns abandoned attempts to the schedule', async () => {
    await sweeper.sweep(NOW);

    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'PROCESSING',
          lastAttemptAt: { lt: new Date(NOW.getTime() - 10 * 60 * 1_000) },
        },
        data: { status: 'PENDING' },
      }),
    );
  });

  it('enqueues nothing when no retry is due', async () => {
    await expect(sweeper.sweep(NOW)).resolves.toBe(0);
    expect(queue.enqueue).not.toHaveBeenCalled();
  });
});
