import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueryNotificationsDto } from './dto/query-notifications.dto.js';
import { notificationSelect, type NotificationRow } from './notification-select.js';

export interface PaginatedNotifications {
  data: NotificationRow[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    unreadCount: number;
  };
}

/**
 * The recipient-facing side of notifications.
 *
 * Every query starts from the authenticated user, and ownership is part of the
 * WHERE clause rather than a check afterwards: an administrator has no route
 * that reads somebody else's inbox, and an id that belongs to another account
 * is indistinguishable from an id that does not exist.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(
    query: QueryNotificationsDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedNotifications> {
    const where = this.buildWhere(query, actor.id);
    const skip = (query.page - 1) * query.limit;

    const [total, unreadCount, data] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({
        where: { recipientId: actor.id, isRead: false },
      }),
      this.prisma.notification.findMany({
        where,
        select: notificationSelect,
        orderBy: { [query.sortBy]: query.sortOrder },
        skip,
        take: query.limit,
      }),
    ]);

    return {
      data,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
        unreadCount,
      },
    };
  }

  /** The unread inbox, newest first. */
  async findUnread(
    query: QueryNotificationsDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedNotifications> {
    const unreadQuery = Object.assign(new QueryNotificationsDto(), query, {
      isRead: false,
      sortBy: 'createdAt' as const,
      sortOrder: 'desc' as const,
    });

    return this.findAll(unreadQuery, actor);
  }

  async findOne(id: string, actor: AuthenticatedUser): Promise<NotificationRow> {
    const notification = await this.prisma.notification.findFirst({
      where: { id, recipientId: actor.id },
      select: notificationSelect,
    });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    return notification;
  }

  /** Idempotent: reading an already read notification keeps its first readAt. */
  async markAsRead(id: string, actor: AuthenticatedUser): Promise<NotificationRow> {
    const existing = await this.prisma.notification.findFirst({
      where: { id, recipientId: actor.id },
      select: { id: true, isRead: true },
    });

    if (!existing) {
      throw new NotFoundException('Notification not found');
    }

    if (existing.isRead) {
      return this.findOne(id, actor);
    }

    return this.prisma.notification.update({
      where: { id: existing.id },
      data: { isRead: true, readAt: new Date() },
      select: notificationSelect,
    });
  }

  async markAllAsRead(actor: AuthenticatedUser): Promise<{ updated: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { recipientId: actor.id, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });

    return { updated: result.count };
  }

  async remove(id: string, actor: AuthenticatedUser): Promise<void> {
    const result = await this.prisma.notification.deleteMany({
      where: { id, recipientId: actor.id },
    });

    if (result.count === 0) {
      throw new NotFoundException('Notification not found');
    }
  }

  private buildWhere(
    query: QueryNotificationsDto,
    recipientId: string,
  ): Prisma.NotificationWhereInput {
    const where: Prisma.NotificationWhereInput = { recipientId };

    if (query.isRead !== undefined) where.isRead = query.isRead;
    if (query.type) where.type = query.type;
    if (query.channel) where.channels = { has: query.channel };

    return where;
  }
}
