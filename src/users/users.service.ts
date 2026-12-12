import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Readable } from 'node:stream';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../generated/prisma/client.js';
import { AuditLogService } from '../activity-logs/audit-log.service.js';
import { diffAuditFields } from '../activity-logs/audit-diff.js';
import { userAuditValues } from '../activity-logs/audit-snapshots.js';
import { ActivityAction } from '../common/enums/activity-action.enum.js';
import { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import { UserStatus } from '../common/enums/user-status.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { buildingsManagedBy } from '../common/policies/building-scope.js';
import {
  canAssignBuilding,
  canAssignRole,
  canManageUser,
  canViewUser,
  visibleRolesFor,
} from '../common/policies/user-policy.js';
import { isUniqueConstraintViolation } from '../common/prisma/prisma-errors.js';
import {
  publicUserSelect,
  toPublicUser,
  type PublicUser,
} from '../common/prisma/user-select.js';
import {
  assertUploadedImages,
  type UploadedImageFile,
} from '../common/storage/image-upload.util.js';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../common/storage/storage.interface.js';
import { hashPassword, verifyPassword } from '../common/utils/password.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateUserDto } from './dto/create-user.dto.js';
import type { QueryUsersDto } from './dto/query-users.dto.js';
import type { UpdatePasswordDto } from './dto/update-password.dto.js';
import type { UpdateUserStatusDto } from './dto/update-user-status.dto.js';
import type { UpdateUserDto } from './dto/update-user.dto.js';

const EMAIL_TAKEN_MESSAGE = 'An account with this email already exists';

export interface PaginatedUsers {
  data: PublicUser[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly audit: AuditLogService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {}

  private get saltRounds(): number {
    return Number(this.configService.get<string | number>('BCRYPT_SALT_ROUNDS') ?? 12);
  }

  async create(dto: CreateUserDto, actor: AuthenticatedUser): Promise<PublicUser> {
    const role = dto.role ?? UserRole.REQUESTER;

    if (!canAssignRole(actor, role)) {
      throw new ForbiddenException('You are not allowed to assign this role');
    }

    await this.assertEmailAvailable(dto.email);

    // Building membership is administrative: a requester reports problems in
    // the building a facility manager placed them in, never in one they picked
    // for themselves.
    if (dto.buildingId) {
      this.assertBuildingAssignable(actor, null, dto.buildingId);
      await this.assertBuildingExists(dto.buildingId);
    }
    const password = await hashPassword(dto.password, this.saltRounds);

    try {
      // The account and its audit row commit together: an account that exists
      // without a trace of who created it would defeat the audit trail.
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            firstName: dto.firstName,
            lastName: dto.lastName,
            email: dto.email,
            password,
            phoneNumber: dto.phoneNumber ?? null,
            buildingId: dto.buildingId ?? null,
            role,
            status: dto.status ?? UserStatus.ACTIVE,
          },
          select: publicUserSelect,
        });

        await tx.activityLog.create({
          data: this.audit.prepare({
            actor,
            // A technician is the one account type worth its own action: the
            // workforce is what a facility manager is accountable for.
            action:
              created.role === UserRole.TECHNICIAN
                ? ActivityAction.TECHNICIAN_CREATED
                : ActivityAction.USER_CREATED,
            entityType: ActivityEntityType.USER,
            entityId: created.id,
            buildingId: created.buildingId,
            description: `Created ${created.role} account ${created.email}`,
            newValues: userAuditValues(created),
          }),
        });

        return created;
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw new ConflictException(EMAIL_TAKEN_MESSAGE);
      }
      throw error;
    }
  }

  async findAll(query: QueryUsersDto, actor: AuthenticatedUser): Promise<PaginatedUsers> {
    const visibleRoles = visibleRolesFor(actor);

    if (visibleRoles !== undefined && visibleRoles.length === 0) {
      throw new ForbiddenException('You do not have permission to list users');
    }

    if (query.role && visibleRoles && !visibleRoles.includes(query.role)) {
      throw new ForbiddenException('You are not allowed to list users with this role');
    }

    const search = query.search?.trim();
    // A facility manager sees only accounts of the buildings they run.
    const buildingScope =
      actor.role === UserRole.FACILITY_MANAGER
        ? { buildingId: { in: buildingsManagedBy(actor) } }
        : {};
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...buildingScope,
      ...(query.role
        ? { role: query.role }
        : visibleRoles
          ? { role: { in: visibleRoles } }
          : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [total, data] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        select: publicUserSelect,
        orderBy: { [query.sortBy]: query.sortOrder },
        skip,
        take: query.limit,
      }),
    ]);

    return {
      data,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async findOne(id: string, actor: AuthenticatedUser): Promise<PublicUser> {
    const user = await this.getEntityOrThrow(id);

    if (!canViewUser(actor, user)) {
      throw new ForbiddenException('You are not allowed to view this account');
    }

    return toPublicUser(user);
  }

  async getOwnProfile(actor: AuthenticatedUser): Promise<PublicUser> {
    return this.findOne(actor.id, actor);
  }

  /** Used by JwtStrategy; only active, non-deleted accounts authenticate. */
  findActiveById(id: string): Promise<Prisma.UserModel | null> {
    return this.prisma.user.findFirst({
      where: { id, deletedAt: null, status: UserStatus.ACTIVE },
    });
  }

  /** Used by AuthService during sign-in; includes the password hash. */
  findByEmailWithPassword(email: string): Promise<Prisma.UserModel | null> {
    return this.prisma.user.findUnique({ where: { email } });
  }

  async update(
    id: string,
    dto: UpdateUserDto,
    actor: AuthenticatedUser,
  ): Promise<PublicUser> {
    const target = await this.getEntityOrThrow(id);
    const isSelf = actor.id === target.id;

    if (!isSelf && !canManageUser(actor, target)) {
      throw new ForbiddenException('You are not allowed to update this account');
    }

    if (dto.role !== undefined) {
      if (isSelf) {
        throw new ForbiddenException('You cannot change your own role');
      }
      if (!canAssignRole(actor, dto.role)) {
        throw new ForbiddenException('You are not allowed to assign this role');
      }
      if (dto.role !== UserRole.ADMIN) {
        await this.assertNotLastAdmin(target);
      }
    }

    const emailChanged = dto.email !== undefined && dto.email !== target.email;
    if (emailChanged && dto.email) {
      await this.assertEmailAvailable(dto.email, target.id);
    }

    const data: Prisma.UserUpdateInput = {};
    if (dto.firstName !== undefined) data.firstName = dto.firstName;
    if (dto.lastName !== undefined) data.lastName = dto.lastName;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.phoneNumber !== undefined) data.phoneNumber = dto.phoneNumber;
    if (dto.profileImage !== undefined) data.profileImage = dto.profileImage;
    // Relation form: the checked update input does not expose the scalar FK.
    if (dto.buildingId !== undefined) {
      const nextBuildingId = dto.buildingId ?? null;

      if (isSelf && !canAssignBuilding(actor, nextBuildingId)) {
        throw new ForbiddenException(
          'You cannot change your own building membership',
        );
      }

      this.assertBuildingAssignable(actor, target.buildingId, nextBuildingId);

      if (nextBuildingId) {
        await this.assertBuildingExists(nextBuildingId);
      }
      data.building = nextBuildingId
        ? { connect: { id: nextBuildingId } }
        : { disconnect: true };
    }
    if (dto.role !== undefined) data.role = dto.role;
    if (emailChanged) data.emailVerified = false;

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('No changes were provided');
    }

    const previousValues = userAuditValues(target);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { id: target.id },
          data,
          select: publicUserSelect,
        });

        // One row for the edit itself, plus a dedicated row per sensitive
        // change so "every role change" is a filter, not a text search.
        const diff = diffAuditFields(previousValues, userAuditValues(updated));
        const rows: Prisma.ActivityLogUncheckedCreateInput[] = [];

        if (diff) {
          rows.push(
            this.audit.prepare({
              actor,
              action: ActivityAction.USER_UPDATED,
              entityType: ActivityEntityType.USER,
              entityId: updated.id,
              buildingId: updated.buildingId,
              description: `Updated account ${updated.email}`,
              previousValues: diff.previousValues,
              newValues: diff.newValues,
              metadata: { changedFields: diff.changedFields },
            }),
          );
        }

        if (diff?.changedFields.includes('role')) {
          rows.push(
            this.audit.prepare({
              actor,
              action: ActivityAction.USER_ROLE_CHANGED,
              entityType: ActivityEntityType.USER,
              entityId: updated.id,
              buildingId: updated.buildingId,
              description: `Changed the role of ${updated.email} from ${target.role} to ${updated.role}`,
              previousValues: { role: target.role },
              newValues: { role: updated.role },
            }),
          );
        }

        if (diff?.changedFields.includes('buildingId')) {
          rows.push(
            this.audit.prepare({
              actor,
              action: ActivityAction.USER_BUILDING_ASSIGNED,
              entityType: ActivityEntityType.USER,
              entityId: updated.id,
              // The building the account now belongs to; when membership was
              // removed the row stays with the building it left.
              buildingId: updated.buildingId ?? target.buildingId,
              description: `Changed the building of ${updated.email}`,
              previousValues: { buildingId: target.buildingId },
              newValues: { buildingId: updated.buildingId },
            }),
          );
        }

        if (rows.length > 0) {
          await tx.activityLog.createMany({ data: rows });
        }

        return updated;
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw new ConflictException(EMAIL_TAKEN_MESSAGE);
      }
      throw error;
    }
  }

  /**
   * Replaces the caller's profile photo. The old binary is removed only after
   * the new one is stored and the row is updated.
   */
  async uploadProfileImage(
    id: string,
    files: readonly UploadedImageFile[] | undefined,
    actor: AuthenticatedUser,
  ): Promise<PublicUser> {
    const target = await this.getEntityOrThrow(id);

    if (actor.id !== target.id) {
      throw new ForbiddenException('You can only change your own profile photo');
    }

    const validated = assertUploadedImages(files);

    if (validated.length !== 1) {
      throw new BadRequestException('Upload exactly one profile photo');
    }

    const file = validated[0];
    const saved = await this.storage.save({
      data: file.data,
      extension: file.extension,
    });

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const result = await tx.user.update({
          where: { id: target.id },
          data: {
            profileImage: `/users/${target.id}/profile-image/content`,
            profileImageKey: saved.key,
          },
          select: publicUserSelect,
        });

        await tx.activityLog.create({
          data: this.audit.prepare({
            actor,
            action: ActivityAction.USER_UPDATED,
            entityType: ActivityEntityType.USER,
            entityId: target.id,
            buildingId: target.buildingId,
            description: 'Changed their profile photo',
            metadata: { changedFields: ['profileImage'] },
          }),
        });

        return result;
      });

      if (target.profileImageKey) {
        await this.storage
          .remove(target.profileImageKey)
          .catch(() => undefined);
      }

      return updated;
    } catch (error) {
      await this.storage.remove(saved.key).catch(() => undefined);
      throw error;
    }
  }

  /** The stored photo, authorised with the same rules as the account. */
  async openProfileImage(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<{ stream: Readable; size: number; mimeType: string }> {
    const target = await this.getEntityOrThrow(id);

    if (!canViewUser(actor, target)) {
      throw new ForbiddenException('You are not allowed to view this account');
    }

    if (!target.profileImageKey) {
      throw new NotFoundException('This account has no profile photo');
    }

    const content = await this.storage.open(target.profileImageKey);

    if (!content) {
      throw new NotFoundException('The profile photo is no longer available');
    }

    // The stored key keeps the validated extension, so the type is known
    // without another column.
    const extension = target.profileImageKey.split('.').pop()?.toLowerCase();
    const mimeType =
      extension === 'png'
        ? 'image/png'
        : extension === 'webp'
          ? 'image/webp'
          : 'image/jpeg';

    return { ...content, mimeType };
  }

  /**
   * Self-service only: proving knowledge of the current password is what
   * authorises the change. All sessions are revoked in the same transaction.
   */
  async updatePassword(
    id: string,
    dto: UpdatePasswordDto,
    actor: AuthenticatedUser,
  ): Promise<void> {
    const target = await this.getEntityOrThrow(id);

    if (actor.id !== target.id) {
      throw new ForbiddenException('You can only change your own password');
    }

    const currentPasswordMatches = await verifyPassword(
      dto.currentPassword,
      target.password,
      this.saltRounds,
    );
    if (!currentPasswordMatches) {
      throw new BadRequestException('Current password is incorrect');
    }

    const reusesCurrentPassword = await verifyPassword(
      dto.newPassword,
      target.password,
      this.saltRounds,
    );
    if (reusesCurrentPassword) {
      throw new BadRequestException(
        'New password must be different from the current password',
      );
    }

    const password = await hashPassword(dto.newPassword, this.saltRounds);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: target.id }, data: { password } });
      await this.revokeSessions(tx, target.id);
      // The event is recorded; the password itself never is.
      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.AUTH_PASSWORD_CHANGED,
          entityType: ActivityEntityType.USER,
          entityId: target.id,
          buildingId: target.buildingId,
          description: 'Changed their password',
          metadata: { sessionsRevoked: true },
        }),
      });
    });
  }

  async updateStatus(
    id: string,
    dto: UpdateUserStatusDto,
    actor: AuthenticatedUser,
  ): Promise<PublicUser> {
    const target = await this.getEntityOrThrow(id);

    if (!canManageUser(actor, target)) {
      throw new ForbiddenException('You are not allowed to change this account status');
    }

    if (dto.status !== target.status) {
      if (dto.status !== UserStatus.ACTIVE) {
        await this.assertNotLastAdmin(target);
      }

      return this.prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { id: target.id },
          data: { status: dto.status },
          select: publicUserSelect,
        });

        // Deactivating or suspending an account ends its sessions immediately.
        if (dto.status !== UserStatus.ACTIVE) {
          await this.revokeSessions(tx, target.id);
        }

        await tx.activityLog.create({
          data: this.audit.prepare({
            actor,
            action:
              dto.status === UserStatus.ACTIVE
                ? ActivityAction.USER_REACTIVATED
                : ActivityAction.USER_DEACTIVATED,
            entityType: ActivityEntityType.USER,
            entityId: updated.id,
            buildingId: updated.buildingId,
            description: `Changed the status of ${updated.email} from ${target.status} to ${dto.status}`,
            previousValues: { status: target.status },
            newValues: { status: dto.status },
          }),
        });

        return updated;
      });
    }

    return toPublicUser(target);
  }

  /**
   * Soft deletion: the row is kept so other modules can still resolve
   * historical references, while the account can no longer sign in.
   */
  async remove(id: string, actor: AuthenticatedUser): Promise<void> {
    const target = await this.getEntityOrThrow(id);

    if (!canManageUser(actor, target)) {
      throw new ForbiddenException('You are not allowed to delete this account');
    }

    await this.assertNotLastAdmin(target);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: target.id },
        data: { status: UserStatus.INACTIVE, deletedAt: new Date() },
      });
      await this.revokeSessions(tx, target.id);
      // Soft deletion keeps the account row, and the audit row keeps the fact
      // that it happened, even once the account is gone from every list.
      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.USER_DEACTIVATED,
          entityType: ActivityEntityType.USER,
          entityId: target.id,
          buildingId: target.buildingId,
          description: `Deleted account ${target.email}`,
          previousValues: { status: target.status, deletedAt: null },
          newValues: { status: UserStatus.INACTIVE, deletedAt: new Date() },
          metadata: { deleted: true },
        }),
      });
    });
  }

  private async getEntityOrThrow(id: string): Promise<Prisma.UserModel> {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  private async assertEmailAvailable(email: string, excludeId?: string): Promise<void> {
    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing && existing.id !== excludeId) {
      throw new ConflictException(EMAIL_TAKEN_MESSAGE);
    }
  }

  private async assertBuildingExists(buildingId: string): Promise<void> {
    const building = await this.prisma.building.findUnique({
      where: { id: buildingId },
      select: { id: true },
    });

    if (!building) {
      throw new BadRequestException('Unknown building');
    }
  }

  /**
   * Building membership is an administrative decision, not a profile field:
   * administrators may assign any building, while a facility manager may only
   * place accounts in a building they run.
   */
  private assertBuildingAssignable(
    actor: AuthenticatedUser,
    currentBuildingId: string | null,
    nextBuildingId: string | null,
  ): void {
    if (actor.role === UserRole.ADMIN) {
      return;
    }

    const managed = buildingsManagedBy(actor);

    if (managed.length === 0) {
      throw new ForbiddenException('You do not manage any building');
    }

    if (nextBuildingId !== null && !canAssignBuilding(actor, nextBuildingId)) {
      throw new ForbiddenException('You can only assign a building you manage');
    }

    if (currentBuildingId !== null && !managed.includes(currentBuildingId)) {
      throw new ForbiddenException(
        'The account belongs to a building you do not manage',
      );
    }
  }

  /**
   * The last active administrator is the only account that can administer the
   * platform, so it cannot be demoted, suspended or deleted.
   */
  private async assertNotLastAdmin(target: Prisma.UserModel): Promise<void> {
    if (target.role !== UserRole.ADMIN) {
      return;
    }

    const remainingAdmins = await this.prisma.user.count({
      where: {
        id: { not: target.id },
        role: UserRole.ADMIN,
        status: UserStatus.ACTIVE,
        deletedAt: null,
      },
    });

    if (remainingAdmins === 0) {
      throw new BadRequestException(
        'Cannot remove the last active ADMIN account',
      );
    }
  }

  private async revokeSessions(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<void> {
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
