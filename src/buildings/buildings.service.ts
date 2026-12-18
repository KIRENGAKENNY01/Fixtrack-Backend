import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { AuditLogService } from '../activity-logs/audit-log.service.js';
import { buildingAuditValues } from '../activity-logs/audit-snapshots.js';
import { ActivityAction } from '../common/enums/activity-action.enum.js';
import { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import { UserStatus } from '../common/enums/user-status.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { buildingsManagedBy } from '../common/policies/building-scope.js';
import { isUniqueConstraintViolation } from '../common/prisma/prisma-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  buildingSelect,
  type BuildingDetail,
  type BuildingDetails,
} from './building-select.js';
import type { AssignBuildingManagerDto } from './dto/assign-building-manager.dto.js';
import type { CreateBuildingDto } from './dto/create-building.dto.js';

/**
 * Building administration. An administrator creates a building and names the
 * FACILITY_MANAGER who runs it; that column is the manager's scope everywhere
 * else in the application.
 */
@Injectable()
export class BuildingsService {
  private readonly logger = new Logger(BuildingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  async create(
    dto: CreateBuildingDto,
    actor: AuthenticatedUser,
  ): Promise<BuildingDetail> {
    this.assertCanAdminister(actor);

    const managerId = dto.managerId ?? null;

    if (managerId) {
      await this.assertFacilityManager(managerId);
    }

    try {
      // The building, the manager assignment it implies and the audit trail
      // commit as one unit.
      const created = await this.prisma.$transaction(async (tx) => {
        const building = await tx.building.create({
          data: {
            name: dto.name,
            code: dto.code,
            address: dto.address ?? null,
            managerId,
          },
          select: buildingSelect,
        });

        const rows: Prisma.ActivityLogUncheckedCreateInput[] = [
          this.audit.prepare({
            actor,
            action: ActivityAction.BUILDING_CREATED,
            entityType: ActivityEntityType.BUILDING,
            entityId: building.id,
            buildingId: building.id,
            description: `Created building ${building.name} (${building.code})`,
            newValues: buildingAuditValues(building),
          }),
        ];

        if (managerId) {
          rows.push(
            this.audit.prepare({
              actor,
              action: ActivityAction.BUILDING_MANAGER_ASSIGNED,
              entityType: ActivityEntityType.BUILDING,
              entityId: building.id,
              buildingId: building.id,
              description: `Assigned a facility manager to ${building.name}`,
              previousValues: { managerId: null },
              newValues: { managerId },
            }),
          );
        }

        await tx.activityLog.createMany({ data: rows });

        if (managerId) {
          await this.giveManagerHomeBuildingIfUnset(tx, managerId, building.id, actor);
        }

        return building;
      });
      this.logger.log(`Building ${created.id} created.`);
      return created;
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw new ConflictException(
          `A building with code ${dto.code} already exists`,
        );
      }
      throw error;
    }
  }

  /** Administrators list every building; everyone else only their own scope. */
  async findAll(actor: AuthenticatedUser): Promise<BuildingDetail[]> {
    return this.prisma.building.findMany({
      where: this.scopeFor(actor),
      select: buildingSelect,
      orderBy: { name: 'asc' },
    });
  }

  /**
   * One building with the counts an administrator asks for: members by role,
   * requests and work orders. The building must be inside the caller's scope.
   */
  async findOne(id: string, actor: AuthenticatedUser): Promise<BuildingDetails> {
    if (actor.role === UserRole.FACILITY_MANAGER) {
      if (!buildingsManagedBy(actor).includes(id)) {
        throw new ForbiddenException('You cannot view this building');
      }
    } else if (actor.role !== UserRole.ADMIN) {
      if (actor.buildingId !== id) {
        throw new ForbiddenException('You cannot view this building');
      }
    }

    const building = await this.prisma.building.findUnique({
      where: { id },
      select: buildingSelect,
    });

    if (!building) {
      throw new NotFoundException('Building not found');
    }

    const [users, technicians, managers, maintenanceRequests, openMaintenanceRequests, workOrders, activeWorkOrders] =
      await Promise.all([
        this.prisma.user.count({ where: { buildingId: id, deletedAt: null } }),
        this.prisma.user.count({
          where: {
            buildingId: id,
            role: UserRole.TECHNICIAN,
            deletedAt: null,
          },
        }),
        this.prisma.user.count({
          where: {
            buildingId: id,
            role: UserRole.FACILITY_MANAGER,
            deletedAt: null,
          },
        }),
        this.prisma.maintenanceRequest.count({ where: { buildingId: id } }),
        this.prisma.maintenanceRequest.count({
          where: { buildingId: id, status: { not: 'CLOSED' } },
        }),
        this.prisma.workOrder.count({ where: { buildingId: id } }),
        this.prisma.workOrder.count({
          where: {
            buildingId: id,
            status: { notIn: ['COMPLETED', 'CANCELLED'] },
          },
        }),
      ]);

    return {
      ...building,
      stats: {
        users,
        technicians,
        managers,
        maintenanceRequests,
        openMaintenanceRequests,
        workOrders,
        activeWorkOrders,
      },
    };
  }

  async assignManager(
    id: string,
    dto: AssignBuildingManagerDto,
    actor: AuthenticatedUser,
  ): Promise<BuildingDetail> {
    this.assertCanAdminister(actor);

    const building = await this.prisma.building.findUnique({
      where: { id },
      select: { id: true, managerId: true },
    });

    if (!building) {
      throw new NotFoundException('Building not found');
    }

    if (dto.managerId) {
      await this.assertFacilityManager(dto.managerId);
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.building.update({
        where: { id: building.id },
        data: { managerId: dto.managerId },
        select: buildingSelect,
      });

      // Assigning, replacing and clearing a manager are distinct events: the
      // first is a handover of the building, the last leaves it unowned.
      if (building.managerId !== dto.managerId) {
        const action =
          building.managerId === null
            ? ActivityAction.BUILDING_MANAGER_ASSIGNED
            : ActivityAction.BUILDING_MANAGER_REASSIGNED;

        await tx.activityLog.create({
          data: this.audit.prepare({
            actor,
            action,
            entityType: ActivityEntityType.BUILDING,
            entityId: updated.id,
            buildingId: updated.id,
            description:
              dto.managerId === null
                ? `Removed the facility manager of ${updated.name}`
                : `Set the facility manager of ${updated.name}`,
            previousValues: { managerId: building.managerId },
            newValues: { managerId: dto.managerId },
          }),
        });
      }

      if (dto.managerId) {
        await this.giveManagerHomeBuildingIfUnset(
          tx,
          dto.managerId,
          building.id,
          actor,
        );
      }

      return updated;
    });
  }

  private assertCanAdminister(actor: AuthenticatedUser): void {
    if (actor.role !== UserRole.ADMIN) {
      throw new ForbiddenException(
        'Only an administrator can create or assign buildings',
      );
    }
  }

  /**
   * The manager id is client input, so it is checked against the account table
   * instead of being written straight into the row.
   */
  private async assertFacilityManager(managerId: string): Promise<void> {
    const manager = await this.prisma.user.findFirst({
      where: {
        id: managerId,
        role: UserRole.FACILITY_MANAGER,
        status: UserStatus.ACTIVE,
        deletedAt: null,
      },
      select: { id: true, buildingId: true },
    });

    if (!manager) {
      throw new BadRequestException(
        'The account does not exist, is not active, or is not a FACILITY_MANAGER',
      );
    }
  }

  /**
   * A manager who has no home building yet gets the one they now run, so a
   * request they submit without a buildingId still has a default. An existing
   * home building is never overwritten.
   */
  private async giveManagerHomeBuildingIfUnset(
    tx: Prisma.TransactionClient,
    managerId: string,
    buildingId: string,
    actor: AuthenticatedUser,
  ): Promise<void> {
    const updated = await tx.user.updateMany({
      where: { id: managerId, buildingId: null },
      data: { buildingId },
    });

    // Only an account that actually moved is audited; a manager who already
    // had a home building is untouched.
    if (updated.count > 0) {
      await tx.activityLog.create({
        data: this.audit.prepare({
          actor,
          action: ActivityAction.USER_BUILDING_ASSIGNED,
          entityType: ActivityEntityType.USER,
          entityId: managerId,
          buildingId,
          description: 'Set the home building of a facility manager',
          previousValues: { buildingId: null },
          newValues: { buildingId },
          metadata: { source: 'building manager assignment' },
        }),
      });
    }
  }

  private scopeFor(actor: AuthenticatedUser): Prisma.BuildingWhereInput {
    if (actor.role === UserRole.ADMIN) {
      return {};
    }

    if (actor.role === UserRole.FACILITY_MANAGER) {
      // Use the shared policy: it also covers a manager whose home building has
      // been set but who has not been named on Building.managerId yet. Without
      // this, creating a manager with a buildingId left GET /buildings empty
      // while every other module already let them work in that building.
      return { id: { in: buildingsManagedBy(actor) } };
    }

    return actor.buildingId ? { id: actor.buildingId } : { id: { in: [] } };
  }
}
