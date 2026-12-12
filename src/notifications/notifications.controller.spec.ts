import { Test, type TestingModule } from '@nestjs/testing';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { QueryNotificationsDto } from './dto/query-notifications.dto.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const NOTIFICATION_ID = '33333333-3333-4333-8333-333333333333';

const actor: AuthenticatedUser = {
  id: USER_ID,
  email: 'tech@fixtrack.test',
  firstName: 'Thabo',
  lastName: 'Dlamini',
  role: UserRole.TECHNICIAN,
};

const page = {
  data: [],
  meta: { page: 1, limit: 20, total: 0, totalPages: 0, unreadCount: 0 },
};

function createServiceMock() {
  return {
    findAll: vi.fn().mockResolvedValue(page),
    findUnread: vi.fn().mockResolvedValue(page),
    findOne: vi.fn().mockResolvedValue({ id: NOTIFICATION_ID }),
    markAsRead: vi.fn().mockResolvedValue({ id: NOTIFICATION_ID, isRead: true }),
    markAllAsRead: vi.fn().mockResolvedValue({ updated: 2 }),
    remove: vi.fn().mockResolvedValue(undefined),
  };
}

describe('NotificationsController', () => {
  let controller: NotificationsController;
  let service: ReturnType<typeof createServiceMock>;

  beforeEach(async () => {
    service = createServiceMock();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [NotificationsController],
      providers: [{ provide: NotificationsService, useValue: service }],
    }).compile();

    controller = module.get(NotificationsController);
  });

  it('passes the authenticated user, never a client id, to every read', async () => {
    const query = new QueryNotificationsDto();

    await controller.findAll(query, actor);
    await controller.findUnread(query, actor);
    await controller.findOne(NOTIFICATION_ID, actor);
    await controller.markAsRead(NOTIFICATION_ID, actor);
    await controller.markAllAsRead(actor);
    await controller.remove(NOTIFICATION_ID, actor);

    expect(service.findAll).toHaveBeenCalledWith(query, actor);
    expect(service.findUnread).toHaveBeenCalledWith(query, actor);
    expect(service.findOne).toHaveBeenCalledWith(NOTIFICATION_ID, actor);
    expect(service.markAsRead).toHaveBeenCalledWith(NOTIFICATION_ID, actor);
    expect(service.markAllAsRead).toHaveBeenCalledWith(actor);
    expect(service.remove).toHaveBeenCalledWith(NOTIFICATION_ID, actor);
  });

  it('returns the service result unchanged', async () => {
    await expect(controller.findAll(new QueryNotificationsDto(), actor)).resolves.toBe(page);
    await expect(controller.markAllAsRead(actor)).resolves.toEqual({ updated: 2 });
    await expect(controller.remove(NOTIFICATION_ID, actor)).resolves.toBeUndefined();
  });
});
