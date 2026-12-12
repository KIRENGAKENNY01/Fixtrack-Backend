import { StreamableFile } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { ROLES_KEY } from '../auth/decorators/roles.decorator.js';
import { MaintenanceCategory } from '../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../common/enums/maintenance-status.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { MaintenanceRequestsController } from './maintenance-requests.controller.js';
import { MaintenanceRequestsService } from './maintenance-requests.service.js';

const REQUEST_ID = '33333333-3333-4333-8333-333333333333';
const IMAGE_ID = '99999999-9999-4999-8999-999999999999';

const actor: AuthenticatedUser = {
  id: '44444444-4444-4444-8444-444444444444',
  email: 'requester@fixtrack.test',
  firstName: 'Rudo',
  lastName: 'Chari',
  role: UserRole.REQUESTER,
  buildingId: '11111111-1111-4111-8111-111111111111',
};

/**
 * Reads the @Roles() metadata from the descriptor so the test never holds a
 * bare reference to a prototype method (which lint flags as unbound).
 */
function rolesFor(method: string): UserRole[] | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(
    MaintenanceRequestsController.prototype,
    method,
  );

  return descriptor?.value
    ? (Reflect.getMetadata(ROLES_KEY, descriptor.value as object) as
        | UserRole[]
        | undefined)
    : undefined;
}

describe('MaintenanceRequestsController', () => {
  let controller: MaintenanceRequestsController;
  let service: {
    create: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    updateStatus: ReturnType<typeof vi.fn>;
    assignTechnician: ReturnType<typeof vi.fn>;
    addImages: ReturnType<typeof vi.fn>;
    listImages: ReturnType<typeof vi.fn>;
    openImage: ReturnType<typeof vi.fn>;
    addComment: ReturnType<typeof vi.fn>;
    listComments: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    service = {
      create: vi.fn(),
      findAll: vi.fn(),
      findOne: vi.fn(),
      update: vi.fn(),
      updateStatus: vi.fn(),
      assignTechnician: vi.fn(),
      addImages: vi.fn(),
      listImages: vi.fn(),
      openImage: vi.fn(),
      addComment: vi.fn(),
      listComments: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [MaintenanceRequestsController],
      providers: [
        { provide: MaintenanceRequestsService, useValue: service },
      ],
    }).compile();

    controller = module.get(MaintenanceRequestsController);
  });

  it('passes the authenticated user, never a client id, when creating', async () => {
    const dto = {
      title: 'Leaking pipe in the bathroom',
      description: 'Water is pooling under the sink.',
      category: MaintenanceCategory.PLUMBING,
      priority: MaintenancePriority.MEDIUM,
    };
    service.create.mockResolvedValue({ id: REQUEST_ID });

    await expect(controller.create(dto, actor)).resolves.toEqual({
      id: REQUEST_ID,
    });
    expect(service.create).toHaveBeenCalledWith(dto, actor);
  });

  it('delegates listing with the query and the actor', async () => {
    const query = { page: 1, limit: 20 };
    service.findAll.mockResolvedValue({ data: [], meta: {} });

    await controller.findAll(query as never, actor);

    expect(service.findAll).toHaveBeenCalledWith(query, actor);
  });

  it('delegates reading, updating and status changes', async () => {
    service.findOne.mockResolvedValue({ id: REQUEST_ID });
    service.update.mockResolvedValue({ id: REQUEST_ID });
    service.updateStatus.mockResolvedValue({ id: REQUEST_ID });
    service.assignTechnician.mockResolvedValue({ id: REQUEST_ID });

    await controller.findOne(REQUEST_ID, actor);
    await controller.update(REQUEST_ID, { title: 'New title' }, actor);
    await controller.updateStatus(
      REQUEST_ID,
      { status: MaintenanceStatus.IN_PROGRESS },
      actor,
    );
    await controller.assignTechnician(
      REQUEST_ID,
      { technicianId: '77777777-7777-4777-8777-777777777777' },
      actor,
    );

    expect(service.findOne).toHaveBeenCalledWith(REQUEST_ID, actor);
    expect(service.update).toHaveBeenCalledWith(
      REQUEST_ID,
      { title: 'New title' },
      actor,
    );
    expect(service.updateStatus).toHaveBeenCalledWith(
      REQUEST_ID,
      { status: MaintenanceStatus.IN_PROGRESS },
      actor,
    );
    expect(service.assignTechnician).toHaveBeenCalledWith(
      REQUEST_ID,
      { technicianId: '77777777-7777-4777-8777-777777777777' },
      actor,
    );
  });

  it('passes uploaded files to the service', async () => {
    const files = [
      {
        originalname: 'leak.png',
        mimetype: 'image/png',
        size: 12,
        buffer: Buffer.from('x'),
      },
    ];
    service.addImages.mockResolvedValue([]);

    await controller.addImages(REQUEST_ID, files, actor);
    await controller.listImages(REQUEST_ID, actor);

    expect(service.addImages).toHaveBeenCalledWith(REQUEST_ID, files, actor);
    expect(service.listImages).toHaveBeenCalledWith(REQUEST_ID, actor);
  });

  it('streams the image with private cache headers', async () => {
    service.openImage.mockResolvedValue({
      stream: Readable.from([Buffer.from('x')]),
      size: 12,
      mimeType: 'image/png',
      filename: 'leak.png',
    });
    const setHeader = vi.fn();
    const response = { set: setHeader } as unknown as Response;

    const file = await controller.downloadImage(
      REQUEST_ID,
      IMAGE_ID,
      actor,
      response,
    );

    expect(file).toBeInstanceOf(StreamableFile);
    expect(setHeader).toHaveBeenCalledWith({
      'Content-Type': 'image/png',
      'Content-Length': '12',
      'Content-Disposition': 'inline; filename="leak.png"',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=60',
    });
  });

  it('restricts creating to requesters and facility managers', () => {
    expect(rolesFor('create')).toEqual([
      UserRole.FACILITY_MANAGER,
      UserRole.REQUESTER,
    ]);
  });

  it('restricts assignment to managers and administrators', () => {
    expect(rolesFor('assignTechnician')).toEqual([
      UserRole.ADMIN,
      UserRole.FACILITY_MANAGER,
    ]);
  });

  it('allows the assigned technician to move a status', () => {
    expect(rolesFor('updateStatus')).toContain(UserRole.TECHNICIAN);
  });

  it('passes a reply to the service and lists the thread', async () => {
    service.addComment.mockResolvedValue({ id: REQUEST_ID });
    service.listComments.mockResolvedValue([]);

    await controller.addComment(REQUEST_ID, { body: 'Is the valve reachable?' }, actor);
    await controller.listComments(REQUEST_ID, actor);

    expect(service.addComment).toHaveBeenCalledWith(
      REQUEST_ID,
      { body: 'Is the valve reachable?' },
      actor,
    );
    expect(service.listComments).toHaveBeenCalledWith(REQUEST_ID, actor);
  });
});
