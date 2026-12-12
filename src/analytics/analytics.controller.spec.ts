import { Test, type TestingModule } from '@nestjs/testing';
import { ROLES_KEY } from '../auth/decorators/roles.decorator.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { AnalyticsController } from './analytics.controller.js';
import { AnalyticsService } from './analytics.service.js';
import {
  BuildingAnalyticsQueryDto,
  MaintenanceRequestAnalyticsQueryDto,
  OverviewQueryDto,
  TechnicianAnalyticsQueryDto,
  TrendAnalyticsQueryDto,
  WorkOrderAnalyticsQueryDto,
} from './dto/analytics-query.dto.js';

const actor: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@fixtrack.test',
  firstName: 'Ada',
  lastName: 'Admin',
  role: UserRole.ADMIN,
};

function createServiceMock() {
  return {
    overview: vi.fn().mockResolvedValue({}),
    maintenanceRequests: vi.fn().mockResolvedValue({}),
    workOrders: vi.fn().mockResolvedValue({}),
    technicians: vi.fn().mockResolvedValue({}),
    categories: vi.fn().mockResolvedValue({}),
    priorities: vi.fn().mockResolvedValue({}),
    buildings: vi.fn().mockResolvedValue({}),
    trends: vi.fn().mockResolvedValue({}),
  };
}

/**
 * Reads the @Roles() metadata off a route handler. The descriptor is used
 * rather than `Controller.prototype.method` so the reference is never treated
 * as an unbound method.
 */
function rolesOf(method: keyof AnalyticsController): UserRole[] {
  const handler = Object.getOwnPropertyDescriptor(
    AnalyticsController.prototype,
    method,
  )?.value as unknown;

  return (Reflect.getMetadata(ROLES_KEY, handler as object) ?? []) as UserRole[];
}

describe('AnalyticsController', () => {
  let controller: AnalyticsController;
  let service: ReturnType<typeof createServiceMock>;

  beforeEach(async () => {
    service = createServiceMock();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AnalyticsController],
      providers: [{ provide: AnalyticsService, useValue: service }],
    }).compile();

    controller = module.get(AnalyticsController);
  });

  it('delegates every endpoint to the service with the caller', async () => {
    const overview = new OverviewQueryDto();
    const requests = new MaintenanceRequestAnalyticsQueryDto();
    const workOrders = new WorkOrderAnalyticsQueryDto();
    const technicians = new TechnicianAnalyticsQueryDto();
    const buildings = new BuildingAnalyticsQueryDto();
    const trends = new TrendAnalyticsQueryDto();

    await controller.overview(overview, actor);
    await controller.maintenanceRequests(requests, actor);
    await controller.workOrders(workOrders, actor);
    await controller.technicians(technicians, actor);
    await controller.categories(requests, actor);
    await controller.priorities(requests, actor);
    await controller.buildings(buildings, actor);
    await controller.trends(trends, actor);

    expect(service.overview).toHaveBeenCalledWith(overview, actor);
    expect(service.maintenanceRequests).toHaveBeenCalledWith(requests, actor);
    expect(service.workOrders).toHaveBeenCalledWith(workOrders, actor);
    expect(service.technicians).toHaveBeenCalledWith(technicians, actor);
    expect(service.categories).toHaveBeenCalledWith(requests, actor);
    expect(service.priorities).toHaveBeenCalledWith(requests, actor);
    expect(service.buildings).toHaveBeenCalledWith(buildings, actor);
    expect(service.trends).toHaveBeenCalledWith(trends, actor);
  });

  it('lets every role read the overview and the trends', () => {
    expect(rolesOf('overview')).toEqual(
      expect.arrayContaining(Object.values(UserRole)),
    );
    expect(rolesOf('trends')).toEqual(
      expect.arrayContaining(Object.values(UserRole)),
    );
  });

  it('keeps technician performance away from requesters', () => {
    expect(rolesOf('technicians')).not.toContain(UserRole.REQUESTER);
    expect(rolesOf('buildings')).not.toContain(UserRole.TECHNICIAN);
    expect(rolesOf('buildings')).not.toContain(UserRole.REQUESTER);
  });

  it('lets a requester read their own request statistics', () => {
    expect(rolesOf('maintenanceRequests')).toContain(UserRole.REQUESTER);
    expect(rolesOf('categories')).toContain(UserRole.REQUESTER);
  });
});
