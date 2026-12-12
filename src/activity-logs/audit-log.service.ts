import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { ActivityAction } from '../common/enums/activity-action.enum.js';
import type { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import type { UserRole } from '../common/enums/user-role.enum.js';
import { currentRequestAuditContext } from '../common/context/request-audit-context.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { sanitizeAuditPayload } from './audit-redaction.js';

/** Who the row should be attributed to when the action happened without a session. */
export interface AuditActorSnapshotInput {
  id?: string | null;
  email?: string | null;
  name?: string | null;
  role?: UserRole | null;
}

export interface AuditRecordInput {
  /** The authenticated actor, or null for an anonymous event. */
  actor: AuthenticatedUser | null;
  action: ActivityAction;
  entityType: ActivityEntityType;
  entityId?: string | null;
  buildingId?: string | null;
  /** One readable sentence; becomes the log's summary in the UI. */
  description: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  /**
   * Fills in (or overrides) the retained actor snapshot. Used for a failed
   * sign-in, where the attempted email is the only identity available.
   */
  actorSnapshot?: AuditActorSnapshotInput;
  ipAddress?: string | null;
  userAgent?: string | null;
}

const MAX_DESCRIPTION_LENGTH = 500;

function truncateDescription(value: string): string {
  const trimmed = value.trim();

  return trimmed.length > MAX_DESCRIPTION_LENGTH
    ? `${trimmed.slice(0, MAX_DESCRIPTION_LENGTH - 1)}…`
    : trimmed;
}

function actorName(actor: Pick<AuthenticatedUser, 'firstName' | 'lastName' | 'email'>): string {
  const name = `${actor.firstName ?? ''} ${actor.lastName ?? ''}`.trim();

  return name.length > 0 ? name : actor.email;
}

/**
 * The write side of the audit trail.
 *
 * Domain services call `prepare()` and pass the result to `activityLog.create`
 * inside the transaction that performs the business change, so a change and its
 * audit row commit or roll back together:
 *
 *     await this.prisma.$transaction([
 *       this.prisma.workOrder.update({ ... }),
 *       this.prisma.activityLog.create({ data: this.audit.prepare({ ... }) }),
 *     ]);
 *
 * `record()` exists for operations that are not a single-row mutation (login,
 * registration). There is deliberately no update or delete method: the table is
 * append-only, and nothing in the application can rewrite history.
 */
@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Builds the row without writing it, for use inside an existing transaction.
   * Redaction and size limits are applied here, so every write path shares one
   * policy.
   */
  prepare(input: AuditRecordInput): Prisma.ActivityLogUncheckedCreateInput {
    const context = currentRequestAuditContext();
    const snapshot = input.actorSnapshot;
    const actor = input.actor;

    return {
      actorId: snapshot?.id !== undefined ? snapshot.id : (actor?.id ?? null),
      actorEmail:
        snapshot?.email !== undefined
          ? snapshot.email
          : (actor?.email ?? null),
      actorName:
        snapshot?.name !== undefined
          ? snapshot.name
          : actor
            ? actorName(actor)
            : null,
      actorRole:
        snapshot?.role !== undefined ? snapshot.role : (actor?.role ?? null),
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      buildingId: input.buildingId ?? null,
      description: truncateDescription(input.description),
      previousValues: toJson(sanitizeAuditPayload(input.previousValues)),
      newValues: toJson(sanitizeAuditPayload(input.newValues)),
      metadata: toJson(sanitizeAuditPayload(input.metadata)),
      ipAddress: (input.ipAddress ?? context?.ipAddress ?? null)?.slice(0, 45) ?? null,
      userAgent:
        (input.userAgent ?? context?.userAgent ?? null)?.slice(0, 512) ?? null,
    };
  }

  prepareMany(
    inputs: readonly AuditRecordInput[],
  ): Prisma.ActivityLogUncheckedCreateInput[] {
    return inputs.map((input) => this.prepare(input));
  }

  /** Writes one row outside a transaction. */
  async record(input: AuditRecordInput): Promise<void> {
    await this.prisma.activityLog.create({ data: this.prepare(input) });
  }

  /** Writes several rows (for example a create plus its building assignment). */
  async recordMany(inputs: readonly AuditRecordInput[]): Promise<void> {
    if (inputs.length === 0) {
      return;
    }

    await this.prisma.activityLog.createMany({ data: this.prepareMany(inputs) });
  }

  /**
   * For authentication events, which cannot join the token-issuance write in a
   * single transaction: a failure to store the audit row must not turn a
   * successful sign-in into an error, but it is logged loudly.
   */
  async recordBestEffort(input: AuditRecordInput): Promise<void> {
    try {
      await this.record(input);
    } catch (error) {
      this.logger.error(
        `Could not store the ${input.action} audit event for ${input.entityType} ${input.entityId ?? '(unknown)'}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}

/** Prisma's JSON input type does not accept `Record<string, unknown>` directly. */
function toJson(
  value: Record<string, unknown> | null,
): Prisma.InputJsonValue | undefined {
  return value === null ? undefined : (value as Prisma.InputJsonValue);
}
