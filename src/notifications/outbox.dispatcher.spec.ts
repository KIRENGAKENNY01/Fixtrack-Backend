import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import type { StoredDomainEvent } from './domain/notification-events.js';
import { NotificationDispatcher } from './handlers/notification-dispatcher.service.js';
import { OutboxDispatcher } from './outbox.dispatcher.js';

const NOW = new Date('2026-11-28T10:00:00.000Z');

function buildEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'event-1',
    type: 'work-order.assigned',
    aggregateType: 'WorkOrder',
    aggregateId: 'work-order-1',
    payload: { workOrderId: 'work-order-1' },
    status: 'PENDING',
    attempts: 0,
    lastError: null,
    dedupeKey: null,
    occurredAt: NOW,
    processedAt: null,
    createdAt: NOW,
    ...overrides,
  };
}

function createPrismaMock() {
  return {
    outboxEvent: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
    },
  };
}

describe('OutboxDispatcher', () => {
  let outbox: OutboxDispatcher;
  let prisma: ReturnType<typeof createPrismaMock>;
  let dispatcher: { dispatch: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    prisma = createPrismaMock();
    dispatcher = { dispatch: vi.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OutboxDispatcher,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationDispatcher, useValue: dispatcher },
      ],
    }).compile();

    outbox = module.get(OutboxDispatcher);
  });

  it('hands a pending event to the notification handlers and marks it processed', async () => {
    prisma.outboxEvent.findMany.mockResolvedValue([buildEvent()]);

    await expect(outbox.dispatchPending(NOW)).resolves.toBe(1);

    expect(dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining<Partial<StoredDomainEvent>>({
        id: 'event-1',
        type: 'work-order.assigned',
        payload: { workOrderId: 'work-order-1' },
      }),
    );
    expect(prisma.outboxEvent.update).toHaveBeenCalledWith({
      where: { id: 'event-1' },
      data: { status: 'PROCESSED', processedAt: expect.any(Date) },
    });
  });

  it('claims an event conditionally, so two instances cannot both handle it', async () => {
    prisma.outboxEvent.findMany.mockResolvedValue([buildEvent()]);

    await outbox.dispatchPending(NOW);

    expect(prisma.outboxEvent.updateMany).toHaveBeenCalledWith({
      where: { id: 'event-1', status: 'PENDING' },
      data: { status: 'PROCESSING', attempts: { increment: 1 } },
    });
  });

  it('skips an event another instance already claimed', async () => {
    prisma.outboxEvent.findMany.mockResolvedValue([buildEvent()]);
    prisma.outboxEvent.updateMany
      .mockResolvedValueOnce({ count: 0 }) // stuck recovery
      .mockResolvedValueOnce({ count: 0 }); // claim lost

    await outbox.dispatchPending(NOW);

    expect(dispatcher.dispatch).not.toHaveBeenCalled();
    expect(prisma.outboxEvent.update).not.toHaveBeenCalled();
  });

  it('keeps a failed event for another attempt', async () => {
    dispatcher.dispatch.mockRejectedValue(new Error('database is unavailable'));
    prisma.outboxEvent.findMany.mockResolvedValue([buildEvent({ attempts: 1 })]);

    await expect(outbox.dispatchPending(NOW)).resolves.toBe(0);

    expect(prisma.outboxEvent.update).toHaveBeenCalledWith({
      where: { id: 'event-1' },
      data: { status: 'PENDING', lastError: 'database is unavailable' },
    });
  });

  it('parks an event that keeps failing instead of losing it', async () => {
    dispatcher.dispatch.mockRejectedValue(new Error('still broken'));
    prisma.outboxEvent.findMany.mockResolvedValue([buildEvent({ attempts: 4 })]);

    await outbox.dispatchPending(NOW);

    expect(prisma.outboxEvent.update).toHaveBeenCalledWith({
      where: { id: 'event-1' },
      data: { status: 'FAILED', lastError: 'still broken' },
    });
  });

  it('recovers events whose worker died mid-dispatch', async () => {
    await outbox.dispatchPending(NOW);

    expect(prisma.outboxEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'PROCESSING',
          occurredAt: { lt: new Date(NOW.getTime() - 5 * 60 * 1_000) },
        },
        data: { status: 'PENDING' },
      }),
    );
  });
});
