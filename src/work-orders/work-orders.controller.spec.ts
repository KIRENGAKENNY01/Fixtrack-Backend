import { Test, type TestingModule } from '@nestjs/testing';
import { ROLES_KEY } from '../auth/decorators/roles.decorator.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import { WorkOrderStatus } from '../common/enums/work-order-status.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { WorkOrdersController } from './work-orders.controller.js';
import { WorkOrdersService } from './work-orders.service.js';

const WORK_ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TECHNICIAN_ID = '77777777-7777-4777-8777-777777777777';

const actor: AuthenticatedUser = {
  id: TECHNICIAN_ID,
  email: 'tech@fixtrack.test',
  firstName: 'Thabo',
  lastName: 'Dlamini',
  role: UserRole.TECHNICIAN,
  buildingId: '11111111-1111-4111-8111-111111111111',
};

/**
 * Reads the @Roles() metadata from the descriptor so the test never holds a
 * bare reference to a prototype method (which lint flags as unbound).
 */
function rolesFor(method: string): UserRole[] | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(
    WorkOrdersController.prototype,
    method,
  );

  return descriptor?.value
    ? (Reflect.getMetadata(ROLES_KEY, descriptor.value as object) as
        | UserRole[]
        | undefined)
    : undefined;
}

describe('WorkOrdersController', () => {
  let controller: WorkOrdersController;
  let service: {
    create: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    findOverdue: ReturnType<typeof vi.fn>;
    findMyWorkOrders: ReturnType<typeof vi.fn>;
    technicianWorkload: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    assign: ReturnType<typeof vi.fn>;
    reassign: ReturnType<typeof vi.fn>;
    updateStatus: ReturnType<typeof vi.fn>;
    complete: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    service = {
      create: vi.fn(),
      findAll: vi.fn(),
      findOverdue: vi.fn(),
      findMyWorkOrders: vi.fn(),
      technicianWorkload: vi.fn(),
      findOne: vi.fn(),
      update: vi.fn(),
      assign: vi.fn(),
      reassign: vi.fn(),
      updateStatus: vi.fn(),
      complete: vi.fn(),
      cancel: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkOrdersController],
      providers: [{ provide: WorkOrdersService, useValue: service }],
    }).compile();

    controller = module.get(WorkOrdersController);
  });

  it('passes the authenticated user, never a client id, when creating', async () => {
    const dto = {
      maintenanceRequestId: '33333333-3333-4333-8333-333333333333',
      description: 'Shut off the riser and replace the mixer body.',
      instructions: 'Isolate the water first.',
    };
    service.create.mockResolvedValue({ id: WORK_ORDER_ID });

    await expect(controller.create(dto, actor)).resolves.toEqual({
      id: WORK_ORDER_ID,
    });
    expect(service.create).toHaveBeenCalledWith(dto, actor);
  });

  it('delegates listing, overdue and the technician queue with the query and actor', async () => {
    const query = { page: 1, limit: 20 };
    service.findAll.mockResolvedValue({ data: [], meta: {} });
    service.findOverdue.mockResolvedValue({ data: [], meta: {} });
    service.findMyWorkOrders.mockResolvedValue({ data: [], meta: {} });
    service.technicianWorkload.mockResolvedValue([]);

    await controller.findAll(query as never, actor);
    await controller.findOverdue(query as never, actor);
    await controller.findMyWorkOrders(query as never, actor);
    await controller.technicianWorkload(query as never, actor);

    expect(service.findAll).toHaveBeenCalledWith(query, actor);
    expect(service.findOverdue).toHaveBeenCalledWith(query, actor);
    expect(service.findMyWorkOrders).toHaveBeenCalledWith(query, actor);
    expect(service.technicianWorkload).toHaveBeenCalledWith(query, actor);
  });

  it('delegates reading, editing and assignment', async () => {
    service.findOne.mockResolvedValue({ id: WORK_ORDER_ID });
    service.update.mockResolvedValue({ id: WORK_ORDER_ID });
    service.assign.mockResolvedValue({ id: WORK_ORDER_ID });
    service.reassign.mockResolvedValue({ id: WORK_ORDER_ID });
    const assignment = { technicianId: TECHNICIAN_ID };

    await controller.findOne(WORK_ORDER_ID, actor);
    await controller.update(WORK_ORDER_ID, { priority: undefined }, actor);
    await controller.assign(WORK_ORDER_ID, assignment, actor);
    await controller.reassign(WORK_ORDER_ID, assignment, actor);

    expect(service.findOne).toHaveBeenCalledWith(WORK_ORDER_ID, actor);
    expect(service.update).toHaveBeenCalledWith(
      WORK_ORDER_ID,
      { priority: undefined },
      actor,
    );
    expect(service.assign).toHaveBeenCalledWith(WORK_ORDER_ID, assignment, actor);
    expect(service.reassign).toHaveBeenCalledWith(
      WORK_ORDER_ID,
      assignment,
      actor,
    );
  });

  it('delegates status changes and cancellation', async () => {
    service.updateStatus.mockResolvedValue({ id: WORK_ORDER_ID });
    service.cancel.mockResolvedValue({ id: WORK_ORDER_ID });
    const cancellation = { reason: 'The request was withdrawn.' };

    await controller.updateStatus(
      WORK_ORDER_ID,
      { status: WorkOrderStatus.IN_PROGRESS },
      actor,
    );
    await controller.cancel(WORK_ORDER_ID, cancellation, actor);

    expect(service.updateStatus).toHaveBeenCalledWith(
      WORK_ORDER_ID,
      { status: WorkOrderStatus.IN_PROGRESS },
      actor,
    );
    expect(service.cancel).toHaveBeenCalledWith(
      WORK_ORDER_ID,
      cancellation,
      actor,
    );
  });

  it('restricts authoring to managers and administrators', async () => {
    expect(rolesFor('create')).toEqual([
      UserRole.ADMIN,
      UserRole.FACILITY_MANAGER,
    ]);
    expect(rolesFor('assign')).toEqual(rolesFor('create'));
    expect(rolesFor('reassign')).toEqual(rolesFor('create'));
    expect(rolesFor('cancel')).toEqual(rolesFor('create'));
  });

  it('lets a technician accept and submit their own job but not author work', async () => {
    expect(rolesFor('updateStatus')).toContain(UserRole.TECHNICIAN);
    expect(rolesFor('submit')).toContain(UserRole.TECHNICIAN);
    expect(rolesFor('create')).not.toContain(UserRole.TECHNICIAN);
    expect(rolesFor('create')).not.toContain(UserRole.REQUESTER);
  });

  it('leaves review and hold to managers', async () => {
    expect(rolesFor('review')).toEqual([
      UserRole.ADMIN,
      UserRole.FACILITY_MANAGER,
    ]);
    expect(rolesFor('hold')).toEqual(rolesFor('review'));
    expect(rolesFor('resume')).toEqual(rolesFor('review'));
  });

  it('gives a technician a personal queue route and nobody else', () => {
    expect(rolesFor('findMyWorkOrders')).toEqual([UserRole.TECHNICIAN]);
  });

  it('keeps requesters read-only', async () => {
    expect(rolesFor('findAll')).toContain(UserRole.REQUESTER);
    expect(rolesFor('findOne')).toContain(UserRole.REQUESTER);
    expect(rolesFor('update')).not.toContain(UserRole.REQUESTER);
    expect(rolesFor('technicianWorkload')).not.toContain(UserRole.REQUESTER);
  });
});
