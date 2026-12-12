import { Test, type TestingModule } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { NotificationType } from '../common/enums/notification-type.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto.js';
import { NotificationPreferencesService } from './notification-preferences.service.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';

const actor: AuthenticatedUser = {
  id: USER_ID,
  email: 'tech@fixtrack.test',
  firstName: 'Thabo',
  lastName: 'Dlamini',
  role: UserRole.TECHNICIAN,
};

function createPrismaMock() {
  return {
    notificationPreference: {
      findMany: vi.fn(),
      upsert: vi.fn(),
    },
    $transaction: vi.fn((operations: unknown[]) => Promise.all(operations)),
  };
}

function buildDto(
  preferences: { type: NotificationType; inApp?: boolean; email?: boolean }[],
): UpdateNotificationPreferencesDto {
  return Object.assign(new UpdateNotificationPreferencesDto(), { preferences });
}

describe('NotificationPreferencesService', () => {
  let service: NotificationPreferencesService;
  let prisma: ReturnType<typeof createPrismaMock>;

  beforeEach(async () => {
    prisma = createPrismaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationPreferencesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(NotificationPreferencesService);
  });

  describe('findAll', () => {
    it('returns every type, defaulting a missing row to both channels on', async () => {
      prisma.notificationPreference.findMany.mockResolvedValue([
        { type: NotificationType.WORK_ORDER_OVERDUE, inApp: true, email: false },
      ]);

      const preferences = await service.findAll(actor);

      expect(preferences).toHaveLength(Object.values(NotificationType).length);
      expect(preferences).toContainEqual({
        type: NotificationType.WORK_ORDER_OVERDUE,
        inApp: true,
        email: false,
      });
      expect(preferences).toContainEqual({
        type: NotificationType.WORK_ORDER_ASSIGNED,
        inApp: true,
        email: true,
      });
      expect(prisma.notificationPreference.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: USER_ID } }),
      );
    });
  });

  describe('update', () => {
    it('creates a row with the defaults for a channel the client omitted', async () => {
      prisma.notificationPreference.findMany.mockResolvedValue([]);
      prisma.notificationPreference.upsert.mockResolvedValue({});

      await service.update(
        buildDto([{ type: NotificationType.WORK_ORDER_COMPLETED, email: false }]),
        actor,
      );

      expect(prisma.notificationPreference.upsert).toHaveBeenCalledWith({
        where: {
          userId_type: {
            userId: USER_ID,
            type: NotificationType.WORK_ORDER_COMPLETED,
          },
        },
        create: {
          userId: USER_ID,
          type: NotificationType.WORK_ORDER_COMPLETED,
          inApp: true,
          email: false,
        },
        update: { inApp: true, email: false },
      });
    });

    it('keeps a stored value when the client only changes the other channel', async () => {
      prisma.notificationPreference.findMany.mockResolvedValue([
        { type: NotificationType.WORK_ORDER_ASSIGNED, inApp: false, email: true },
      ]);
      prisma.notificationPreference.upsert.mockResolvedValue({});

      await service.update(
        buildDto([{ type: NotificationType.WORK_ORDER_ASSIGNED, email: false }]),
        actor,
      );

      expect(prisma.notificationPreference.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          // inApp stays false: turning email off must not turn in-app on.
          update: { inApp: false, email: false },
        }),
      );
    });

    it('only touches the caller’s rows and returns the complete list', async () => {
      prisma.notificationPreference.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { type: NotificationType.WORK_ORDER_ASSIGNED, inApp: true, email: true },
        ]);
      prisma.notificationPreference.upsert.mockResolvedValue({});

      const preferences = await service.update(
        buildDto([{ type: NotificationType.WORK_ORDER_ASSIGNED }]),
        actor,
      );

      expect(prisma.notificationPreference.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId_type: {
              userId: USER_ID,
              type: NotificationType.WORK_ORDER_ASSIGNED,
            },
          },
        }),
      );
      expect(preferences).toHaveLength(Object.values(NotificationType).length);
    });
  });

  describe('validation', () => {
    it('rejects an unknown type, a duplicate type or an empty batch', async () => {
      const unknownType = await validate(
        plainToInstance(UpdateNotificationPreferencesDto, {
          preferences: [{ type: 'NOT_A_TYPE', inApp: true }],
        }),
      );
      expect(unknownType.map((error) => error.property)).toEqual(['preferences']);

      const duplicateType = await validate(
        plainToInstance(UpdateNotificationPreferencesDto, {
          preferences: [
            { type: NotificationType.WORK_ORDER_OVERDUE, inApp: false },
            { type: NotificationType.WORK_ORDER_OVERDUE, email: false },
          ],
        }),
      );
      expect(duplicateType.map((error) => error.property)).toEqual(['preferences']);

      const empty = await validate(
        plainToInstance(UpdateNotificationPreferencesDto, { preferences: [] }),
      );
      expect(empty.map((error) => error.property)).toEqual(['preferences']);
    });

    it('rejects a non-boolean channel value', async () => {
      const errors = await validate(
        plainToInstance(UpdateNotificationPreferencesDto, {
          preferences: [{ type: NotificationType.WORK_ORDER_OVERDUE, email: 'yes' }],
        }),
      );

      expect(errors.map((error) => error.property)).toEqual(['preferences']);
    });
  });
});
