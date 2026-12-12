import { Test, type TestingModule } from '@nestjs/testing';
import { ROLES_KEY } from '../auth/decorators/roles.decorator.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { BuildingsController } from './buildings.controller.js';
import { BuildingsService } from './buildings.service.js';

const BUILDING_ID = '11111111-1111-4111-8111-111111111111';
const MANAGER_ID = '66666666-6666-4666-8666-666666666666';

const admin: AuthenticatedUser = {
  id: '88888888-8888-4888-8888-888888888888',
  email: 'admin@fixtrack.test',
  firstName: 'Ada',
  lastName: 'Admin',
  role: UserRole.ADMIN,
};

/**
 * Reads the @Roles() metadata from the descriptor so the test never holds a
 * bare reference to a prototype method (which lint flags as unbound).
 */
function rolesFor(method: string): UserRole[] | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(
    BuildingsController.prototype,
    method,
  );

  return descriptor?.value
    ? (Reflect.getMetadata(ROLES_KEY, descriptor.value as object) as
        | UserRole[]
        | undefined)
    : undefined;
}

describe('BuildingsController', () => {
  let controller: BuildingsController;
  let service: {
    create: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    assignManager: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    service = {
      create: vi.fn(),
      findAll: vi.fn(),
      assignManager: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [BuildingsController],
      providers: [{ provide: BuildingsService, useValue: service }],
    }).compile();

    controller = module.get(BuildingsController);
  });

  it('restricts building creation and manager assignment to administrators', () => {
    expect(rolesFor('create')).toEqual([UserRole.ADMIN]);
    expect(rolesFor('assignManager')).toEqual([
      UserRole.ADMIN,
    ]);
  });

  it('delegates creation to the service with the authenticated actor', async () => {
    const dto = { name: 'Maple Tower', code: 'MPL' };

    await controller.create(dto, admin);

    expect(service.create).toHaveBeenCalledWith(dto, admin);
  });

  it('lists the buildings in scope', async () => {
    await controller.findAll(admin);

    expect(service.findAll).toHaveBeenCalledWith(admin);
  });

  it('delegates manager assignment to the service', async () => {
    await controller.assignManager(BUILDING_ID, { managerId: MANAGER_ID }, admin);

    expect(service.assignManager).toHaveBeenCalledWith(
      BUILDING_ID,
      { managerId: MANAGER_ID },
      admin,
    );
  });
});
