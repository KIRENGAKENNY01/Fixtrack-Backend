import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, type TestingModule } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import type { Prisma } from '../generated/prisma/client.js';
import { AuditLogService } from '../activity-logs/audit-log.service.js';
import { ActivityAction } from '../common/enums/activity-action.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import { UserStatus } from '../common/enums/user-status.enum.js';
import { toPublicUser } from '../common/prisma/user-select.js';
import { hashPassword } from '../common/utils/password.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersService } from '../users/users.service.js';
import { AuthService } from './auth.service.js';
import { hashRefreshToken } from './refresh-token.util.js';

const REFRESH_SECRET = 'unit-test-refresh-secret-at-least-32-chars';

const configValues: Record<string, string | number> = {
  BCRYPT_SALT_ROUNDS: 4,
  JWT_ACCESS_TOKEN_EXPIRATION: '15m',
  JWT_REFRESH_SECRET: REFRESH_SECRET,
  JWT_REFRESH_TOKEN_EXPIRATION: '7d',
};

function createPrismaMock() {
  const mock = {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    building: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    refreshToken: {
      create: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    activityLog: { create: vi.fn() },
    $transaction: vi.fn(),
  };

  mock.$transaction.mockImplementation((input: unknown) =>
    typeof input === 'function'
      ? (input as (tx: unknown) => Promise<unknown>)(mock)
      : Promise.all(input as Promise<unknown>[]),
  );

  return mock;
}

describe('AuthService', () => {
  let service: AuthService;
  let prisma: ReturnType<typeof createPrismaMock>;
  let usersService: {
    findByEmailWithPassword: ReturnType<typeof vi.fn>;
    getOwnProfile: ReturnType<typeof vi.fn>;
    findActiveById: ReturnType<typeof vi.fn>;
  };
  let jwtService: { signAsync: ReturnType<typeof vi.fn> };
  let audit: {
    prepare: ReturnType<typeof vi.fn>;
    record: ReturnType<typeof vi.fn>;
    recordBestEffort: ReturnType<typeof vi.fn>;
  };

  let hashedPassword: string;

  const buildUser = (overrides: Partial<Prisma.UserModel> = {}): Prisma.UserModel => ({
    id: '9f4b1c1e-1f1a-4c1e-9c1e-111111111111',
    firstName: 'Amara',
    lastName: 'Nkosi',
    email: 'amara@example.com',
    password: hashedPassword,
    phoneNumber: null,
    buildingId: null,
    role: UserRole.REQUESTER,
    status: UserStatus.ACTIVE,
    profileImage: null,
    profileImageKey: null,
    emailVerified: false,
    lastLoginAt: null,
    deletedAt: null,
    createdAt: new Date('2026-01-01T08:00:00.000Z'),
    updatedAt: new Date('2026-01-01T08:00:00.000Z'),
    ...overrides,
  });

  beforeAll(async () => {
    hashedPassword = await hashPassword('Str0ng!Passw0rd', 4);
  });

  beforeEach(async () => {
    prisma = createPrismaMock();
    usersService = {
      findByEmailWithPassword: vi.fn(),
      getOwnProfile: vi.fn(),
      findActiveById: vi.fn(),
    };
    jwtService = { signAsync: vi.fn().mockResolvedValue('signed-access-token') };
    audit = {
      prepare: vi.fn((input: Record<string, unknown>) => ({ ...input })),
      record: vi.fn(),
      recordBestEffort: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwtService },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn((key: string) => configValues[key]),
            getOrThrow: vi.fn((key: string) => configValues[key]),
          },
        },
        { provide: UsersService, useValue: usersService },
        { provide: AuditLogService, useValue: audit },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('authentication audit', () => {
    it('records a successful sign-in against the account', async () => {
      usersService.findByEmailWithPassword.mockResolvedValue(buildUser());
      prisma.user.update.mockResolvedValue(buildUser());
      prisma.refreshToken.create.mockResolvedValue({});

      await service.login({ email: 'amara@example.com', password: 'Str0ng!Passw0rd' });

      expect(audit.recordBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({
          action: ActivityAction.AUTH_LOGIN_SUCCEEDED,
          entityId: buildUser().id,
        }),
      );
    });

    it('records a failed sign-in with the attempted email but no actor', async () => {
      usersService.findByEmailWithPassword.mockResolvedValue(null);

      await expect(
        service.login({ email: 'ghost@example.com', password: 'Wr0ng!Passw0rd' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      const event = audit.recordBestEffort.mock.calls[0][0];
      expect(event).toMatchObject({
        action: ActivityAction.AUTH_LOGIN_FAILED,
        actor: null,
        entityId: null,
        actorSnapshot: { email: 'ghost@example.com' },
        metadata: { reason: 'UNKNOWN_EMAIL' },
      });
      expect(JSON.stringify(event)).not.toContain('Wr0ng!Passw0rd');
    });
  });

  describe('register', () => {
    it('creates a REQUESTER account and returns it without the password hash', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      // Mirrors the `select` used by the service: public columns only.
      prisma.user.create.mockResolvedValue({
        ...toPublicUser(buildUser()),
        id: 'new-user-id',
      });

      const result = await service.register({
        firstName: 'Amara',
        lastName: 'Nkosi',
        email: 'amara@example.com',
        password: 'Str0ng!Passw0rd',
      });

      expect(result).not.toHaveProperty('password');
      const createArgs = prisma.user.create.mock.calls[0][0];
      expect(createArgs.data.role).toBe(UserRole.REQUESTER);
      expect(createArgs.data.status).toBe(UserStatus.ACTIVE);
    });

    it('hashes the password with bcrypt instead of storing it', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(toPublicUser(buildUser()));

      await service.register({
        firstName: 'Amara',
        lastName: 'Nkosi',
        email: 'amara@example.com',
        password: 'Str0ng!Passw0rd',
      });

      const storedPassword = prisma.user.create.mock.calls[0][0].data.password;
      expect(storedPassword).not.toBe('Str0ng!Passw0rd');
      expect(storedPassword.startsWith('$2')).toBe(true);
      await expect(bcrypt.compare('Str0ng!Passw0rd', storedPassword)).resolves.toBe(true);
    });

    it('rejects an email that is already registered', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'existing-id' });

      await expect(
        service.register({
          firstName: 'Amara',
          lastName: 'Nkosi',
          email: 'amara@example.com',
          password: 'Str0ng!Passw0rd',
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('places the account in the building chosen by name', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.building.findFirst.mockResolvedValue({ id: 'building-id' });
      prisma.user.create.mockResolvedValue(
        toPublicUser(buildUser({ buildingId: 'building-id' })),
      );

      await service.register({
        firstName: 'Amara',
        lastName: 'Nkosi',
        email: 'amara@example.com',
        password: 'Str0ng!Passw0rd',
        buildingName: '  Maple Tower  ',
      });

      expect(prisma.building.findFirst).toHaveBeenCalledWith({
        where: { name: { equals: 'Maple Tower', mode: 'insensitive' } },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      expect(prisma.user.create.mock.calls[0][0].data.buildingId).toBe(
        'building-id',
      );
    });

    it('rejects a building name that does not exist', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.building.findFirst.mockResolvedValue(null);

      await expect(
        service.register({
          firstName: 'Amara',
          lastName: 'Nkosi',
          email: 'amara@example.com',
          password: 'Str0ng!Passw0rd',
          buildingName: 'Atlantis',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('leaves the account without a building when none is chosen', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(toPublicUser(buildUser()));

      await service.register({
        firstName: 'Amara',
        lastName: 'Nkosi',
        email: 'amara@example.com',
        password: 'Str0ng!Passw0rd',
      });

      expect(prisma.building.findFirst).not.toHaveBeenCalled();
      expect(prisma.user.create.mock.calls[0][0].data.buildingId).toBeNull();
    });

    it('maps a unique-constraint race to a conflict', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockRejectedValue({ code: 'P2002' });

      await expect(
        service.register({
          firstName: 'Amara',
          lastName: 'Nkosi',
          email: 'amara@example.com',
          password: 'Str0ng!Passw0rd',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('login', () => {
    it('returns a token pair, records the login and hides the password', async () => {
      const user = buildUser();
      usersService.findByEmailWithPassword.mockResolvedValue(user);
      prisma.refreshToken.create.mockResolvedValue({});

      const result = await service.login({
        email: user.email,
        password: 'Str0ng!Passw0rd',
      });

      expect(result.accessToken).toBe('signed-access-token');
      expect(result.refreshToken).toEqual(expect.any(String));
      expect(result.tokenType).toBe('Bearer');
      expect(result.accessTokenExpiresIn).toBe(900);
      expect(result.user).not.toHaveProperty('password');

      expect(jwtService.signAsync).toHaveBeenCalledWith({
        sub: user.id,
        email: user.email,
        role: user.role,
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: user.id },
        data: { lastLoginAt: expect.any(Date) },
      });
    });

    it('stores only the refresh-token hash', async () => {
      usersService.findByEmailWithPassword.mockResolvedValue(buildUser());
      prisma.refreshToken.create.mockResolvedValue({});

      const result = await service.login({
        email: 'amara@example.com',
        password: 'Str0ng!Passw0rd',
      });

      const stored = prisma.refreshToken.create.mock.calls[0][0].data;
      expect(stored.tokenHash).toBe(hashRefreshToken(result.refreshToken, REFRESH_SECRET));
      expect(stored.tokenHash).not.toBe(result.refreshToken);
      expect(stored.tokenHash).toHaveLength(64);
    });

    it('rejects an incorrect password', async () => {
      usersService.findByEmailWithPassword.mockResolvedValue(buildUser());

      await expect(
        service.login({ email: 'amara@example.com', password: 'Wr0ng!Passw0rd' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('rejects an unknown email with the same error', async () => {
      usersService.findByEmailWithPassword.mockResolvedValue(null);

      await expect(
        service.login({ email: 'nobody@example.com', password: 'Str0ng!Passw0rd' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('refuses a suspended account', async () => {
      usersService.findByEmailWithPassword.mockResolvedValue(
        buildUser({ status: UserStatus.SUSPENDED }),
      );

      await expect(
        service.login({ email: 'amara@example.com', password: 'Str0ng!Passw0rd' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses an inactive account', async () => {
      usersService.findByEmailWithPassword.mockResolvedValue(
        buildUser({ status: UserStatus.INACTIVE }),
      );

      await expect(
        service.login({ email: 'amara@example.com', password: 'Str0ng!Passw0rd' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses a soft-deleted account', async () => {
      usersService.findByEmailWithPassword.mockResolvedValue(
        buildUser({ deletedAt: new Date() }),
      );

      await expect(
        service.login({ email: 'amara@example.com', password: 'Str0ng!Passw0rd' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('refresh', () => {
    it('rotates the refresh token and revokes the presented one', async () => {
      const user = buildUser();
      const stored = {
        id: 'token-id',
        tokenHash: hashRefreshToken('old-refresh-token', REFRESH_SECRET),
        userId: user.id,
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        replacedByTokenHash: null,
        createdAt: new Date(),
        user,
      };
      prisma.refreshToken.findUnique.mockResolvedValue(stored);
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
      prisma.refreshToken.create.mockResolvedValue({});

      const result = await service.refresh({ refreshToken: 'old-refresh-token' });

      expect(result.refreshToken).not.toBe('old-refresh-token');
      expect(result.accessToken).toBe('signed-access-token');

      const revokeArgs = prisma.refreshToken.updateMany.mock.calls[0][0];
      expect(revokeArgs.where).toEqual({ id: 'token-id', revokedAt: null });
      expect(revokeArgs.data.revokedAt).toBeInstanceOf(Date);
      expect(revokeArgs.data.replacedByTokenHash).toBe(
        hashRefreshToken(result.refreshToken, REFRESH_SECRET),
      );

      const created = prisma.refreshToken.create.mock.calls[0][0].data;
      expect(created.tokenHash).toBe(hashRefreshToken(result.refreshToken, REFRESH_SECRET));
      expect(created.userId).toBe(user.id);
    });

    it('rejects an unknown refresh token', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(null);

      await expect(
        service.refresh({ refreshToken: 'not-a-token' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects an expired refresh token', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        id: 'token-id',
        userId: 'user-id',
        expiresAt: new Date(Date.now() - 1),
        revokedAt: null,
        user: buildUser(),
      });

      await expect(
        service.refresh({ refreshToken: 'expired' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('revokes the whole session family when a spent token is replayed', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        id: 'token-id',
        userId: 'user-id',
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: new Date(),
        user: buildUser(),
      });

      await expect(
        service.refresh({ refreshToken: 'already-used' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-id', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('rejects when another request spent the token first', async () => {
      const user = buildUser();
      prisma.refreshToken.findUnique.mockResolvedValue({
        id: 'token-id',
        userId: user.id,
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        user,
      });
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.refresh({ refreshToken: 'racing-token' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('logout', () => {
    const actor = {
      id: 'user-id',
      email: 'amara@example.com',
      firstName: 'Amara',
      lastName: 'Nkosi',
      role: UserRole.REQUESTER,
    };

    it('revokes the supplied refresh token', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({ userId: actor.id });
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.logout(actor, { refreshToken: 'current-token' });

      expect(result.message).toBe('Logged out successfully');
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: {
          tokenHash: hashRefreshToken('current-token', REFRESH_SECRET),
          userId: actor.id,
          revokedAt: null,
        },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('refuses to revoke a token that belongs to another user', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({ userId: 'someone-else' });

      await expect(
        service.logout(actor, { refreshToken: 'foreign-token' }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('revokes every session when no token is supplied', async () => {
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 3 });

      await service.logout(actor, {});

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: actor.id, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });
  });

  describe('getCurrentUser', () => {
    it('returns the authenticated profile', async () => {
      const profile = { id: 'user-id', email: 'amara@example.com' };
      usersService.getOwnProfile.mockResolvedValue(profile);

      const actor = {
        id: 'user-id',
        email: 'amara@example.com',
        firstName: 'Amara',
        lastName: 'Nkosi',
        role: UserRole.REQUESTER,
      };

      await expect(service.getCurrentUser(actor)).resolves.toBe(profile);
      expect(usersService.getOwnProfile).toHaveBeenCalledWith(actor);
    });
  });
});
