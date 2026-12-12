import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import type { Prisma } from '../generated/prisma/client.js';
import { AuditLogService } from '../activity-logs/audit-log.service.js';
import { ActivityAction } from '../common/enums/activity-action.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import { UserStatus } from '../common/enums/user-status.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { hashPassword } from '../common/utils/password.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { STORAGE_SERVICE } from '../common/storage/storage.interface.js';
import { UsersService } from './users.service.js';

function createAuditMock() {
  return {
    prepare: vi.fn((input: Record<string, unknown>) => ({ ...input })),
    prepareMany: vi.fn((inputs: Record<string, unknown>[]) => inputs),
    record: vi.fn(),
    recordMany: vi.fn(),
    recordBestEffort: vi.fn(),
  };
}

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
    refreshToken: {
      updateMany: vi.fn(),
    },
    building: {
      findUnique: vi.fn(),
    },
    activityLog: {
      create: vi.fn(),
      createMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  mock.$transaction.mockImplementation((input: unknown) =>
    typeof input === 'function'
      ? (input as (tx: unknown) => Promise<unknown>)(mock)
      : Promise.all(input as Promise<unknown>[]),
  );

  return mock;
}

describe('UsersService', () => {
  let service: UsersService;
  let prisma: ReturnType<typeof createPrismaMock>;
  let audit: ReturnType<typeof createAuditMock>;
  let hashedPassword: string;

  const BUILDING_A = 'building-a';
  const BUILDING_B = 'building-b';

  const admin: AuthenticatedUser = {
    id: 'admin-id',
    email: 'admin@fixtrack.test',
    firstName: 'Ada',
    lastName: 'Admin',
    role: UserRole.ADMIN,
  };
  const manager: AuthenticatedUser = {
    id: 'manager-id',
    email: 'manager@fixtrack.test',
    firstName: 'Mo',
    lastName: 'Manager',
    role: UserRole.FACILITY_MANAGER,
    buildingId: BUILDING_A,
  };
  const requester: AuthenticatedUser = {
    id: 'requester-id',
    email: 'rudo@fixtrack.test',
    firstName: 'Rudo',
    lastName: 'Chari',
    role: UserRole.REQUESTER,
    buildingId: BUILDING_A,
  };
  const technician: AuthenticatedUser = {
    id: 'technician-id',
    email: 'tech@fixtrack.test',
    firstName: 'Tia',
    lastName: 'Tech',
    role: UserRole.TECHNICIAN,
  };

  const buildUser = (overrides: Partial<Prisma.UserModel> = {}): Prisma.UserModel => ({
    id: technician.id,
    firstName: technician.firstName,
    lastName: technician.lastName,
    email: technician.email,
    password: hashedPassword,
    phoneNumber: null,
    buildingId: null,
    role: UserRole.TECHNICIAN,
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
    audit = createAuditMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: AuditLogService, useValue: audit },
        { provide: PrismaService, useValue: prisma },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn((key: string) =>
              key === 'BCRYPT_SALT_ROUNDS' ? 4 : undefined,
            ),
          },
        },
        {
          provide: STORAGE_SERVICE,
          useValue: {
            save: vi.fn().mockResolvedValue({ key: 'photo.jpg', size: 10 }),
            open: vi.fn().mockResolvedValue(null),
            remove: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  describe('create', () => {
    it('creates an account with the requested role and a hashed password', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(buildUser());

      await service.create(
        {
          firstName: 'Tia',
          lastName: 'Tech',
          email: 'tech@fixtrack.test',
          password: 'Str0ng!Passw0rd',
          role: UserRole.TECHNICIAN,
        },
        admin,
      );

      const data = prisma.user.create.mock.calls[0][0].data;
      expect(data.role).toBe(UserRole.TECHNICIAN);
      expect(data.password).not.toBe('Str0ng!Passw0rd');
      await expect(bcrypt.compare('Str0ng!Passw0rd', data.password)).resolves.toBe(true);
    });

    it('rejects a duplicate email', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'existing' });

      await expect(
        service.create(
          {
            firstName: 'Tia',
            lastName: 'Tech',
            email: 'tech@fixtrack.test',
            password: 'Str0ng!Passw0rd',
          },
          admin,
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('refuses a role the caller may not assign', async () => {
      await expect(
        service.create(
          {
            firstName: 'Root',
            lastName: 'Two',
            email: 'root2@fixtrack.test',
            password: 'Str0ng!Passw0rd',
            role: UserRole.ADMIN,
          },
          manager,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('places a requester in the facility manager’s own building', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.building.findUnique.mockResolvedValue({ id: BUILDING_A });
      prisma.user.create.mockResolvedValue(
        buildUser({ role: UserRole.REQUESTER, buildingId: BUILDING_A }),
      );

      await service.create(
        {
          firstName: 'Rudo',
          lastName: 'Chari',
          email: 'rudo@fixtrack.test',
          password: 'Str0ng!Passw0rd',
          role: UserRole.REQUESTER,
          buildingId: BUILDING_A,
        },
        manager,
      );

      expect(prisma.building.findUnique).toHaveBeenCalledWith({
        where: { id: BUILDING_A },
        select: { id: true },
      });
      expect(prisma.user.create.mock.calls[0][0].data.buildingId).toBe(BUILDING_A);
    });

    it('refuses a facility manager placing an account in another building', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.create(
          {
            firstName: 'Rudo',
            lastName: 'Chari',
            email: 'rudo@fixtrack.test',
            password: 'Str0ng!Passw0rd',
            role: UserRole.REQUESTER,
            buildingId: BUILDING_B,
          },
          manager,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.user.create).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('returns a page of users with pagination metadata', async () => {
      prisma.user.count.mockResolvedValue(42);
      prisma.user.findMany.mockResolvedValue([buildUser()]);

      const result = await service.findAll(
        { page: 1, limit: 20, sortBy: 'createdAt', sortOrder: 'desc' } as never,
        admin,
      );

      expect(result.data).toHaveLength(1);
      expect(result.meta).toEqual({ page: 1, limit: 20, total: 42, totalPages: 3 });
      expect(prisma.user.findMany.mock.calls[0][0]).toMatchObject({
        skip: 0,
        take: 20,
        orderBy: { createdAt: 'desc' },
      });
    });

    it('applies pagination offsets', async () => {
      prisma.user.count.mockResolvedValue(25);
      prisma.user.findMany.mockResolvedValue([]);

      const result = await service.findAll(
        { page: 3, limit: 10, sortBy: 'email', sortOrder: 'asc' } as never,
        admin,
      );

      expect(prisma.user.findMany.mock.calls[0][0]).toMatchObject({
        skip: 20,
        take: 10,
        orderBy: { email: 'asc' },
      });
      expect(result.meta.totalPages).toBe(3);
    });

    it('searches names and email case-insensitively', async () => {
      prisma.user.count.mockResolvedValue(0);
      prisma.user.findMany.mockResolvedValue([]);

      await service.findAll(
        { page: 1, limit: 20, search: ' amara ', sortBy: 'createdAt', sortOrder: 'desc' } as never,
        admin,
      );

      const where = prisma.user.findMany.mock.calls[0][0].where;
      expect(where.OR).toEqual([
        { firstName: { contains: 'amara', mode: 'insensitive' } },
        { lastName: { contains: 'amara', mode: 'insensitive' } },
        { email: { contains: 'amara', mode: 'insensitive' } },
      ]);
    });

    it('filters by role and status', async () => {
      prisma.user.count.mockResolvedValue(1);
      prisma.user.findMany.mockResolvedValue([buildUser()]);

      await service.findAll(
        {
          page: 1,
          limit: 20,
          role: UserRole.TECHNICIAN,
          status: UserStatus.SUSPENDED,
          sortBy: 'createdAt',
          sortOrder: 'desc',
        } as never,
        admin,
      );

      const where = prisma.user.findMany.mock.calls[0][0].where;
      expect(where.role).toBe(UserRole.TECHNICIAN);
      expect(where.status).toBe(UserStatus.SUSPENDED);
      expect(where.deletedAt).toBeNull();
    });

    it('limits a facility manager to operational roles', async () => {
      prisma.user.count.mockResolvedValue(0);
      prisma.user.findMany.mockResolvedValue([]);

      await service.findAll(
        { page: 1, limit: 20, sortBy: 'createdAt', sortOrder: 'desc' } as never,
        manager,
      );

      const where = prisma.user.findMany.mock.calls[0][0].where;
      expect(where.role).toEqual({ in: [UserRole.TECHNICIAN, UserRole.REQUESTER] });
    });

    it('refuses a facility manager asking for an administrative role', async () => {
      await expect(
        service.findAll(
          {
            page: 1,
            limit: 20,
            role: UserRole.ADMIN,
            sortBy: 'createdAt',
            sortOrder: 'desc',
          } as never,
          manager,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('findOne', () => {
    it('returns the user without secrets', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());

      const result = await service.findOne(technician.id, technician);

      expect(result).not.toHaveProperty('password');
      expect(result.email).toBe(technician.email);
    });

    it('throws NotFound for a missing user', async () => {
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(service.findOne('missing-id', admin)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('forbids a technician reading another account', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser({ id: 'other-user' }));

      await expect(service.findOne('other-user', technician)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('update', () => {
    it('updates the caller’s own profile fields', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());
      prisma.user.update.mockResolvedValue(buildUser({ firstName: 'Tiana' }));

      const result = await service.update(
        technician.id,
        { firstName: 'Tiana' },
        technician,
      );

      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: technician.id },
          data: { firstName: 'Tiana' },
        }),
      );
      expect(result.firstName).toBe('Tiana');
    });

    it('rejects an empty update', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());

      await expect(service.update(technician.id, {}, technician)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('refuses a self role change', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());

      await expect(
        service.update(technician.id, { role: UserRole.ADMIN }, technician),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('refuses a technician editing another account', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser({ id: 'someone-else' }));

      await expect(
        service.update('someone-else', { firstName: 'Hacked' }, technician),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses an ADMIN promoting someone to ADMIN', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());

      await expect(
        service.update(technician.id, { role: UserRole.ADMIN }, admin),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lets an ADMIN change another user’s role', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());
      prisma.user.update.mockResolvedValue(buildUser({ role: UserRole.FACILITY_MANAGER }));

      await service.update(technician.id, { role: UserRole.FACILITY_MANAGER }, admin);

      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { role: UserRole.FACILITY_MANAGER } }),
      );
    });

    it('resets emailVerified when the email changes and checks uniqueness', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.update.mockResolvedValue(buildUser({ email: 'new@fixtrack.test' }));

      await service.update(technician.id, { email: 'new@fixtrack.test' }, technician);

      expect(prisma.user.update.mock.calls[0][0].data).toEqual({
        email: 'new@fixtrack.test',
        emailVerified: false,
      });
    });

    it('refuses a requester joining a building on their own', async () => {
      prisma.user.findFirst.mockResolvedValue(
        buildUser({
          id: requester.id,
          role: UserRole.REQUESTER,
          buildingId: BUILDING_A,
        }),
      );

      await expect(
        service.update(requester.id, { buildingId: BUILDING_B }, requester),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('lets a facility manager place a new requester in their building', async () => {
      prisma.user.findFirst.mockResolvedValue(
        buildUser({ id: 'requester-id', role: UserRole.REQUESTER, buildingId: null }),
      );
      prisma.building.findUnique.mockResolvedValue({ id: BUILDING_A });
      prisma.user.update.mockResolvedValue(
        buildUser({
          id: 'requester-id',
          role: UserRole.REQUESTER,
          buildingId: BUILDING_A,
        }),
      );

      await service.update('requester-id', { buildingId: BUILDING_A }, manager);

      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { building: { connect: { id: BUILDING_A } } },
        }),
      );
    });

    it('lets a facility manager use any building they manage', async () => {
      prisma.user.findFirst.mockResolvedValue(
        buildUser({ id: 'requester-id', role: UserRole.REQUESTER, buildingId: null }),
      );
      prisma.building.findUnique.mockResolvedValue({ id: BUILDING_B });
      prisma.user.update.mockResolvedValue(
        buildUser({
          id: 'requester-id',
          role: UserRole.REQUESTER,
          buildingId: BUILDING_B,
        }),
      );

      await service.update('requester-id', { buildingId: BUILDING_B }, {
        ...manager,
        managedBuildingIds: [BUILDING_A, BUILDING_B],
      });

      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { building: { connect: { id: BUILDING_B } } },
        }),
      );
    });

    it('refuses a facility manager moving an account from another building', async () => {
      prisma.user.findFirst.mockResolvedValue(
        buildUser({ id: 'requester-id', role: UserRole.REQUESTER, buildingId: BUILDING_B }),
      );

      await expect(
        service.update('requester-id', { buildingId: BUILDING_A }, manager),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('lets an administrator assign any building', async () => {
      prisma.user.findFirst.mockResolvedValue(
        buildUser({ id: 'requester-id', role: UserRole.REQUESTER, buildingId: BUILDING_A }),
      );
      prisma.building.findUnique.mockResolvedValue({ id: BUILDING_B });
      prisma.user.update.mockResolvedValue(
        buildUser({ id: 'requester-id', role: UserRole.REQUESTER, buildingId: BUILDING_B }),
      );

      await service.update('requester-id', { buildingId: BUILDING_B }, admin);

      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { building: { connect: { id: BUILDING_B } } },
        }),
      );
    });
  });

  describe('updatePassword', () => {
    it('hashes the new password and revokes every session', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());
      prisma.user.update.mockResolvedValue(buildUser());
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });

      await service.updatePassword(
        technician.id,
        { currentPassword: 'Str0ng!Passw0rd', newPassword: 'N3w!Passw0rd' },
        technician,
      );

      const storedPassword = prisma.user.update.mock.calls[0][0].data.password;
      expect(storedPassword).not.toBe('N3w!Passw0rd');
      await expect(bcrypt.compare('N3w!Passw0rd', storedPassword)).resolves.toBe(true);

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: technician.id, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('rejects an incorrect current password', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());

      await expect(
        service.updatePassword(
          technician.id,
          { currentPassword: 'Wr0ng!Passw0rd', newPassword: 'N3w!Passw0rd' },
          technician,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('rejects reusing the current password', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());

      await expect(
        service.updatePassword(
          technician.id,
          { currentPassword: 'Str0ng!Passw0rd', newPassword: 'Str0ng!Passw0rd' },
          technician,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses changing another user’s password', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser({ id: 'someone-else' }));

      await expect(
        service.updatePassword(
          'someone-else',
          { currentPassword: 'Str0ng!Passw0rd', newPassword: 'N3w!Passw0rd' },
          technician,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('updateStatus', () => {
    it('suspends an account and revokes its sessions', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());
      prisma.user.update.mockResolvedValue(buildUser({ status: UserStatus.SUSPENDED }));
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.updateStatus(
        technician.id,
        { status: UserStatus.SUSPENDED },
        admin,
      );

      expect(result.status).toBe(UserStatus.SUSPENDED);
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: technician.id, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('does not revoke sessions when activating an account', async () => {
      prisma.user.findFirst.mockResolvedValue(
        buildUser({ status: UserStatus.INACTIVE }),
      );
      prisma.user.update.mockResolvedValue(buildUser({ status: UserStatus.ACTIVE }));

      await service.updateStatus(
        technician.id,
        { status: UserStatus.ACTIVE },
        admin,
      );

      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('refuses a manager changing an administrator status', async () => {
      prisma.user.findFirst.mockResolvedValue(
        buildUser({ id: admin.id, role: UserRole.ADMIN }),
      );

      await expect(
        service.updateStatus(admin.id, { status: UserStatus.SUSPENDED }, manager),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses changing your own status', async () => {
      prisma.user.findFirst.mockResolvedValue(
        buildUser({ id: 'admin-id', role: UserRole.ADMIN }),
      );

      await expect(
        service.updateStatus(admin.id, { status: UserStatus.INACTIVE }, admin),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('audit trail', () => {
    it('records who created a technician, in the same transaction', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(buildUser());

      await service.create(
        {
          firstName: 'Tia',
          lastName: 'Tech',
          email: 'tech@fixtrack.test',
          password: 'Str0ng!Passw0rd',
          role: UserRole.TECHNICIAN,
        },
        admin,
      );

      expect(prisma.$transaction).toHaveBeenCalled();
      expect(prisma.activityLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: ActivityAction.TECHNICIAN_CREATED,
          actor: expect.objectContaining({ id: admin.id, email: admin.email }),
          entityId: technician.id,
        }),
      });
    });

    it('records a role change with the previous and the new role', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());
      prisma.user.update.mockResolvedValue(
        buildUser({ role: UserRole.FACILITY_MANAGER }),
      );

      await service.update(technician.id, { role: UserRole.FACILITY_MANAGER }, admin);

      const rows = prisma.activityLog.createMany.mock.calls[0][0].data;
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: ActivityAction.USER_ROLE_CHANGED,
            previousValues: { role: UserRole.TECHNICIAN },
            newValues: { role: UserRole.FACILITY_MANAGER },
            actor: expect.objectContaining({ id: admin.id }),
          }),
        ]),
      );
    });

    it('records a password change without the password', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());
      prisma.user.update.mockResolvedValue(buildUser());
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });

      await service.updatePassword(
        technician.id,
        { currentPassword: 'Str0ng!Passw0rd', newPassword: 'N3w!Passw0rd' },
        technician,
      );

      const data = prisma.activityLog.create.mock.calls[0][0].data;
      expect(data.action).toBe(ActivityAction.AUTH_PASSWORD_CHANGED);
      expect(JSON.stringify(data)).not.toContain('N3w!Passw0rd');
      expect(JSON.stringify(data)).not.toContain('Str0ng!Passw0rd');
    });

    it('records a deactivation with its previous status', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());
      prisma.user.update.mockResolvedValue(
        buildUser({ status: UserStatus.SUSPENDED }),
      );
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });

      await service.updateStatus(
        technician.id,
        { status: UserStatus.SUSPENDED },
        admin,
      );

      expect(prisma.activityLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: ActivityAction.USER_DEACTIVATED,
          previousValues: { status: UserStatus.ACTIVE },
          newValues: { status: UserStatus.SUSPENDED },
        }),
      });
    });
  });

  describe('remove', () => {
    it('soft-deletes an account and revokes its sessions', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser());
      prisma.user.update.mockResolvedValue(buildUser());
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });

      await service.remove(technician.id, admin);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: technician.id },
        data: { status: UserStatus.INACTIVE, deletedAt: expect.any(Date) },
      });
      expect(prisma.refreshToken.updateMany).toHaveBeenCalled();
    });

    it('refuses a technician deleting another account', async () => {
      prisma.user.findFirst.mockResolvedValue(buildUser({ id: 'someone-else' }));

      await expect(service.remove('someone-else', technician)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('never deletes the last active ADMIN', async () => {
      prisma.user.findFirst.mockResolvedValue(
        buildUser({ id: 'other-admin', role: UserRole.ADMIN }),
      );
      prisma.user.count.mockResolvedValue(0);

      await expect(service.remove('other-admin', admin)).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });
});
