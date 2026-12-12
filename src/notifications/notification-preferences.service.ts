import { Injectable } from '@nestjs/common';
import { NotificationType } from '../common/enums/notification-type.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto.js';

export interface NotificationPreferenceView {
  type: NotificationType;
  inApp: boolean;
  email: boolean;
}

/**
 * Per-user channel choices.
 *
 * A missing row means "both channels on", so the API always returns a complete
 * list and a newly added notification type needs no backfill. Only the caller's
 * own preferences are ever read or written.
 */
@Injectable()
export class NotificationPreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(actor: AuthenticatedUser): Promise<NotificationPreferenceView[]> {
    const stored = await this.prisma.notificationPreference.findMany({
      where: { userId: actor.id },
      select: { type: true, inApp: true, email: true },
    });

    const byType = new Map(stored.map((preference) => [preference.type, preference]));

    return Object.values(NotificationType).map((type) => {
      const preference = byType.get(type);

      return {
        type,
        inApp: preference?.inApp ?? true,
        email: preference?.email ?? true,
      };
    });
  }

  /**
   * Upserts the supplied types in one transaction. A channel that is omitted
   * keeps its current value, so turning email off cannot silently turn the
   * in-app notification on (or the other way round).
   */
  async update(
    dto: UpdateNotificationPreferencesDto,
    actor: AuthenticatedUser,
  ): Promise<NotificationPreferenceView[]> {
    const existing = await this.prisma.notificationPreference.findMany({
      where: { userId: actor.id, type: { in: dto.preferences.map((item) => item.type) } },
      select: { type: true, inApp: true, email: true },
    });

    const current = new Map(existing.map((preference) => [preference.type, preference]));

    await this.prisma.$transaction(
      dto.preferences.map((item) => {
        const stored = current.get(item.type);
        const inApp = item.inApp ?? stored?.inApp ?? true;
        const email = item.email ?? stored?.email ?? true;

        return this.prisma.notificationPreference.upsert({
          where: { userId_type: { userId: actor.id, type: item.type } },
          create: { userId: actor.id, type: item.type, inApp, email },
          update: { inApp, email },
        });
      }),
    );

    return this.findAll(actor);
  }
}
