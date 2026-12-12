import { NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { NotificationChannel } from '../common/enums/notification-channel.enum.js';
import { NotificationType } from '../common/enums/notification-type.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueryNotificationsDto } from './dto/query-notifications.dto.js';
import type { NotificationRow } from './notification-select.js';
import { NotificationsService } from './notifications.service.js';

const RECIPIENT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const NOTIFICATION_ID = '33333333-3333-4333-8333-333333333333';

function buildActor(id: string, role: UserRole = UserRole.TECHNICIAN): AuthenticatedUser {
  return {
    id,
    email: `${id}@fixtrack.test`,
    firstName: 'Test',
    lastName: 'User',
    role,
  };
}

const recipient = buildActor(RECIPIENT_ID);
const otherUser = buildActor(OTHER_USER_ID);
// An administrator is still an ordinary recipient: no role reads another
// account's inbox.
const admin = buildActor(OTHER_USER_ID, UserRole.ADMIN);

function buildNotification(overrides: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: NOTIFICATION_ID,
    type: NotificationType.WORK_ORDER_ASSIGNED,
    channels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
    title: 'New work order assigned',
    message: '"Replace the mixer tap" was assigned to you.',
    isRead: false,
    readAt: null,
    metadata: { workOrderId: 'work-order-1' },
    createdAt: new Date('2026-11-28T08:00:00.000Z'),
    deliveries: [
      { channel: NotificationChannel.EMAIL, status: 'SENT', attempts: 1, sentAt: new Date() },
      { channel: NotificationChannel.IN_APP, status: 'SENT', attempts: 0, sentAt: new Date() },
    ],
    ...overrides,
  };
}

function createPrismaMock() {
  return {
    notification: {
      findMany: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
}

describe('NotificationsService', () => {
  let service: NotificationsService;
  let prisma: ReturnType<typeof createPrismaMock>;

  beforeEach(async () => {
    prisma = createPrismaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(NotificationsService);
  });

  describe('findAll', () => {
    it('only ever queries the caller’s notifications', async () => {
      prisma.notification.count.mockResolvedValue(0);
      prisma.notification.findMany.mockResolvedValue([]);

      await service.findAll(new QueryNotificationsDto(), recipient);

      expect(prisma.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { recipientId: RECIPIENT_ID } }),
      );
      expect(prisma.notification.count).toHaveBeenCalledWith({
        where: { recipientId: RECIPIENT_ID },
      });
    });

    it('applies the read, type and channel filters', async () => {
      prisma.notification.count.mockResolvedValue(0);
      prisma.notification.findMany.mockResolvedValue([]);

      const query = Object.assign(new QueryNotificationsDto(), {
        isRead: false,
        type: NotificationType.WORK_ORDER_ASSIGNED,
        channel: NotificationChannel.EMAIL,
      });

      await service.findAll(query, recipient);

      expect(prisma.notification.findMany.mock.calls[0]?.[0].where).toEqual({
        recipientId: RECIPIENT_ID,
        isRead: false,
        type: NotificationType.WORK_ORDER_ASSIGNED,
        channels: { has: NotificationChannel.EMAIL },
      });
    });

    it('paginates and reports the unread count independently of the page', async () => {
      prisma.notification.count
        .mockResolvedValueOnce(12)
        .mockResolvedValueOnce(5);
      prisma.notification.findMany.mockResolvedValue([buildNotification()]);

      const query = Object.assign(new QueryNotificationsDto(), {
        page: 2,
        limit: 5,
      });

      const page = await service.findAll(query, recipient);

      expect(prisma.notification.findMany.mock.calls[0]?.[0].skip).toBe(5);
      expect(prisma.notification.findMany.mock.calls[0]?.[0].take).toBe(5);
      expect(page.meta).toEqual({
        page: 2,
        limit: 5,
        total: 12,
        totalPages: 3,
        unreadCount: 5,
      });
    });
  });

  describe('findUnread', () => {
    it('forces the unread filter regardless of the query', async () => {
      prisma.notification.count.mockResolvedValue(0);
      prisma.notification.findMany.mockResolvedValue([]);

      const query = Object.assign(new QueryNotificationsDto(), { isRead: true });

      await service.findUnread(query, recipient);

      expect(prisma.notification.findMany.mock.calls[0]?.[0].where).toMatchObject({
        recipientId: RECIPIENT_ID,
        isRead: false,
      });
    });
  });

  describe('findOne', () => {
    it('returns one of the caller’s notifications', async () => {
      prisma.notification.findFirst.mockResolvedValue(buildNotification());

      await expect(service.findOne(NOTIFICATION_ID, recipient)).resolves.toMatchObject({
        id: NOTIFICATION_ID,
      });
    });

    it('answers 404 — not 403 — for another account’s notification', async () => {
      prisma.notification.findFirst.mockResolvedValue(null);

      await expect(service.findOne(NOTIFICATION_ID, otherUser)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      // Ownership is part of the query, so the row is never even loaded.
      expect(prisma.notification.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: NOTIFICATION_ID, recipientId: OTHER_USER_ID },
        }),
      );
    });

    it('gives an administrator no access to somebody else’s notification', async () => {
      prisma.notification.findFirst.mockResolvedValue(null);

      await expect(service.findOne(NOTIFICATION_ID, admin)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('markAsRead', () => {
    it('records the read timestamp', async () => {
      prisma.notification.findFirst.mockResolvedValue({
        id: NOTIFICATION_ID,
        isRead: false,
      });
      prisma.notification.update.mockResolvedValue(
        buildNotification({ isRead: true, readAt: new Date() }),
      );

      const updated = await service.markAsRead(NOTIFICATION_ID, recipient);

      expect(prisma.notification.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: NOTIFICATION_ID },
          data: { isRead: true, readAt: expect.any(Date) },
        }),
      );
      expect(updated.isRead).toBe(true);
    });

    it('keeps the original read timestamp when it is already read', async () => {
      const readAt = new Date('2026-11-27T09:00:00.000Z');
      prisma.notification.findFirst
        .mockResolvedValueOnce({ id: NOTIFICATION_ID, isRead: true })
        .mockResolvedValueOnce(buildNotification({ isRead: true, readAt }));

      const notification = await service.markAsRead(NOTIFICATION_ID, recipient);

      expect(prisma.notification.update).not.toHaveBeenCalled();
      expect(notification.readAt).toEqual(readAt);
    });

    it('refuses a notification that belongs to someone else', async () => {
      prisma.notification.findFirst.mockResolvedValue(null);

      await expect(
        service.markAsRead(NOTIFICATION_ID, otherUser),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.notification.update).not.toHaveBeenCalled();
    });
  });

  describe('markAllAsRead', () => {
    it('marks only the caller’s unread notifications and reports the count', async () => {
      prisma.notification.updateMany.mockResolvedValue({ count: 4 });

      await expect(service.markAllAsRead(recipient)).resolves.toEqual({ updated: 4 });
      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: { recipientId: RECIPIENT_ID, isRead: false },
        data: { isRead: true, readAt: expect.any(Date) },
      });
    });
  });

  describe('remove', () => {
    it('deletes one of the caller’s notifications', async () => {
      prisma.notification.deleteMany.mockResolvedValue({ count: 1 });

      await expect(service.remove(NOTIFICATION_ID, recipient)).resolves.toBeUndefined();
      expect(prisma.notification.deleteMany).toHaveBeenCalledWith({
        where: { id: NOTIFICATION_ID, recipientId: RECIPIENT_ID },
      });
    });

    it('answers 404 when nothing was deleted', async () => {
      prisma.notification.deleteMany.mockResolvedValue({ count: 0 });

      await expect(
        service.remove(NOTIFICATION_ID, otherUser),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
