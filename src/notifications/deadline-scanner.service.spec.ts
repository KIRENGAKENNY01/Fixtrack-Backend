import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { DomainEventsService } from './domain/domain-events.service.js';
import { DeadlineScannerService } from './deadline-scanner.service.js';

const NOW = new Date('2026-11-28T10:00:00.000Z');
const SOON = new Date('2026-11-28T20:00:00.000Z');
const PAST = new Date('2026-11-27T10:00:00.000Z');

function createPrismaMock() {
  return { workOrder: { findMany: vi.fn() } };
}

describe('DeadlineScannerService', () => {
  let scanner: DeadlineScannerService;
  let prisma: ReturnType<typeof createPrismaMock>;
  let events: { publish: ReturnType<typeof vi.fn>; prepare: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    prisma = createPrismaMock();
    events = {
      publish: vi.fn().mockResolvedValue(true),
      prepare: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeadlineScannerService,
        { provide: PrismaService, useValue: prisma },
        { provide: DomainEventsService, useValue: events },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn((key: string) =>
              key === 'NOTIFICATIONS_DEADLINE_WINDOW_HOURS' ? 24 : undefined,
            ),
          },
        },
      ],
    }).compile();

    scanner = module.get(DeadlineScannerService);
  });

  it('warns about work orders due inside the window', async () => {
    prisma.workOrder.findMany
      .mockResolvedValueOnce([{ id: 'work-order-1', deadline: SOON }])
      .mockResolvedValueOnce([]);

    const result = await scanner.scan(NOW);

    expect(result).toEqual({ approaching: 1, overdue: 0 });
    expect(prisma.workOrder.findMany.mock.calls[0]?.[0].where).toMatchObject({
      status: { in: expect.arrayContaining(['ASSIGNED', 'IN_PROGRESS']) },
      technicianId: { not: null },
      deadline: { gt: NOW, lte: new Date(NOW.getTime() + 24 * 60 * 60 * 1_000) },
    });
    expect(events.publish).toHaveBeenCalledWith({
      type: 'work-order.deadline-approaching',
      payload: { workOrderId: 'work-order-1', deadline: SOON.toISOString() },
      dedupeKey: `work-order.deadline-approaching:work-order-1:${SOON.toISOString()}`,
    });
  });

  it('publishes one overdue event per passed deadline', async () => {
    prisma.workOrder.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'work-order-2', deadline: PAST }]);

    await scanner.scan(NOW);

    expect(prisma.workOrder.findMany.mock.calls[1]?.[0].where).toMatchObject({
      deadline: { lt: NOW },
    });
    expect(events.publish).toHaveBeenCalledWith({
      type: 'work-order.overdue',
      payload: { workOrderId: 'work-order-2', deadline: PAST.toISOString() },
      dedupeKey: `work-order.overdue:work-order-2:${PAST.toISOString()}`,
    });
  });

  it('does not count an event the outbox already holds', async () => {
    prisma.workOrder.findMany
      .mockResolvedValueOnce([{ id: 'work-order-1', deadline: SOON }])
      .mockResolvedValueOnce([]);
    events.publish.mockResolvedValue(false);

    await expect(scanner.scan(NOW)).resolves.toEqual({ approaching: 0, overdue: 0 });
  });

  it('ignores a work order without a deadline', async () => {
    prisma.workOrder.findMany
      .mockResolvedValueOnce([{ id: 'work-order-3', deadline: null }])
      .mockResolvedValueOnce([]);

    await scanner.scan(NOW);

    expect(events.publish).not.toHaveBeenCalled();
  });
});
