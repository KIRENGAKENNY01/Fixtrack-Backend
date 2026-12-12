import { ConflictException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { UserRole } from '../common/enums/user-role.enum.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

describe('AuthController', () => {
  let controller: AuthController;
  let authService: {
    register: ReturnType<typeof vi.fn>;
    listSignupBuildings: ReturnType<typeof vi.fn>;
    login: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
    logout: ReturnType<typeof vi.fn>;
    getCurrentUser: ReturnType<typeof vi.fn>;
  };

  const actor = {
    id: 'user-id',
    email: 'amara@example.com',
    firstName: 'Amara',
    lastName: 'Nkosi',
    role: UserRole.REQUESTER,
  };

  beforeEach(async () => {
    authService = {
      register: vi.fn(),
      listSignupBuildings: vi.fn(),
      login: vi.fn(),
      refresh: vi.fn(),
      logout: vi.fn(),
      getCurrentUser: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('delegates registration to the service', async () => {
    const dto = {
      firstName: 'Amara',
      lastName: 'Nkosi',
      email: 'amara@example.com',
      password: 'Str0ng!Passw0rd',
    };
    const created = { id: 'new-id', email: dto.email };
    authService.register.mockResolvedValue(created);

    await expect(controller.register(dto)).resolves.toBe(created);
    expect(authService.register).toHaveBeenCalledWith(dto);
  });

  it('lists the buildings a new account can choose from', async () => {
    const buildings = [{ id: 'building-id', name: 'Maple Tower', code: 'MPL' }];
    authService.listSignupBuildings.mockResolvedValue(buildings);

    await expect(controller.listBuildings()).resolves.toBe(buildings);
    expect(authService.listSignupBuildings).toHaveBeenCalled();
  });

  it('returns the token pair from login', async () => {
    const dto = { email: 'amara@example.com', password: 'Str0ng!Passw0rd' };
    const tokens = {
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenType: 'Bearer',
      accessTokenExpiresIn: 900,
      user: { id: 'user-id' },
    };
    authService.login.mockResolvedValue(tokens);

    await expect(controller.login(dto)).resolves.toBe(tokens);
    expect(authService.login).toHaveBeenCalledWith(dto);
  });

  it('delegates refresh with the supplied token', async () => {
    authService.refresh.mockResolvedValue({ accessToken: 'new' });

    await controller.refresh({ refreshToken: 'old' });

    expect(authService.refresh).toHaveBeenCalledWith({ refreshToken: 'old' });
  });

  it('passes the authenticated user and body to logout', async () => {
    authService.logout.mockResolvedValue({ message: 'Logged out successfully' });

    await expect(controller.logout(actor, {})).resolves.toEqual({
      message: 'Logged out successfully',
    });
    expect(authService.logout).toHaveBeenCalledWith(actor, {});
  });

  it('returns the current user profile', async () => {
    authService.getCurrentUser.mockResolvedValue({ id: actor.id });

    await controller.me(actor);

    expect(authService.getCurrentUser).toHaveBeenCalledWith(actor);
  });

  it('propagates service exceptions', async () => {
    authService.register.mockRejectedValue(new ConflictException('taken'));

    await expect(
      controller.register({
        firstName: 'Amara',
        lastName: 'Nkosi',
        email: 'amara@example.com',
        password: 'Str0ng!Passw0rd',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
