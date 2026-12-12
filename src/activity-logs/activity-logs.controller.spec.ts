import { Reflector } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { ROLES_KEY } from '../auth/decorators/roles.decorator.js';
import { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { ActivityLogsController } from './activity-logs.controller.js';
import { ActivityLogsService } from './activity-logs.service.js';
import type { QueryActivityLogsDto } from './dto/query-activity-logs.dto.js';

const LOG_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '44444444-4444-4444-8444-444444444444';
const BUILDING_ID = '11111111-1111-4111-8111-111111111111';

const actor: AuthenticatedUser = {
  id: USER_ID,
  email: 'admin@fixtrack.test',
  firstName: 'Ada',
  lastName: 'Admin',
  role: UserRole.ADMIN,
};

const query = { page: 1, limit: 20, sortOrder: 'desc' } as QueryActivityLogsDto;

describe('ActivityLogsController', () => {
  let controller: ActivityLogsController;
  let service: {
    findAll: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    findForEntity: ReturnType<typeof vi.fn>;
    findForUser: ReturnType<typeof vi.fn>;
    findForBuilding: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    service = {
      findAll: vi.fn().mockResolvedValue({ data: [], meta: {} }),
      findOne: vi.fn().mockResolvedValue({ id: LOG_ID }),
      findForEntity: vi.fn().mockResolvedValue({ data: [], meta: {} }),
      findForUser: vi.fn().mockResolvedValue({ data: [], meta: {} }),
      findForBuilding: vi.fn().mockResolvedValue({ data: [], meta: {} }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ActivityLogsController],
      providers: [{ provide: ActivityLogsService, useValue: service }],
    }).compile();

    controller = module.get(ActivityLogsController);
  });

  it('delegates the list with the query and the caller', async () => {
    await controller.findAll(query, actor);

    expect(service.findAll).toHaveBeenCalledWith(query, actor);
  });

  it('delegates the entity, user and building histories', async () => {
    await controller.findForEntity(
      ActivityEntityType.WORK_ORDER,
      LOG_ID,
      query,
      actor,
    );
    await controller.findForUser(USER_ID, query, actor);
    await controller.findForBuilding(BUILDING_ID, query, actor);

    expect(service.findForEntity).toHaveBeenCalledWith(
      ActivityEntityType.WORK_ORDER,
      LOG_ID,
      query,
      actor,
    );
    expect(service.findForUser).toHaveBeenCalledWith(USER_ID, query, actor);
    expect(service.findForBuilding).toHaveBeenCalledWith(
      BUILDING_ID,
      query,
      actor,
    );
  });

  it('delegates a single row', async () => {
    await controller.findOne(LOG_ID, actor);

    expect(service.findOne).toHaveBeenCalledWith(LOG_ID, actor);
  });

  it('is readable only by the three audit roles', () => {
    // Class-level metadata: the global RolesGuard reads the class when the
    // handler declares nothing, so every route inherits this list.
    const roles = new Reflector().get<unknown>(ROLES_KEY, ActivityLogsController);

    expect(roles).toEqual([
      UserRole.ADMIN,
      UserRole.FACILITY_MANAGER,
      UserRole.TECHNICIAN,
      UserRole.REQUESTER,
    ]);
  });

  it('has no write routes', () => {
    const routes = Object.getOwnPropertyNames(
      ActivityLogsController.prototype,
    ).filter((name) => name !== 'constructor');

    for (const method of ['create', 'update', 'remove', 'delete', 'patch']) {
      expect(routes).not.toContain(method);
    }
  });
});
