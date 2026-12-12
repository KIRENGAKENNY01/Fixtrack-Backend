import { Test, type TestingModule } from '@nestjs/testing';
import { runWithRequestAuditContext } from '../common/context/request-audit-context.js';
import { ActivityAction } from '../common/enums/activity-action.enum.js';
import { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogService, type AuditRecordInput } from './audit-log.service.js';

function createPrismaMock() {
  return {
    activityLog: {
      create: vi.fn().mockResolvedValue({ id: 'log-1' }),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

const manager: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'manager@fixtrack.test',
  firstName: 'Mo',
  lastName: 'Manager',
  role: UserRole.FACILITY_MANAGER,
  buildingId: '22222222-2222-4222-8222-222222222222',
};

function buildInput(overrides: Partial<AuditRecordInput> = {}): AuditRecordInput {
  return {
    actor: manager,
    action: ActivityAction.WORK_ORDER_COMPLETED,
    entityType: ActivityEntityType.WORK_ORDER,
    entityId: '33333333-3333-4333-8333-333333333333',
    buildingId: manager.buildingId,
    description: 'Completed work order "Leaking mixer"',
    ...overrides,
  };
}

describe('AuditLogService', () => {
  let service: AuditLogService;
  let prisma: ReturnType<typeof createPrismaMock>;

  beforeEach(async () => {
    prisma = createPrismaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditLogService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(AuditLogService);
  });

  describe('prepare', () => {
    it('records the actor snapshot next to the reference', () => {
      const data = service.prepare(buildInput());

      expect(data).toMatchObject({
        actorId: manager.id,
        actorEmail: manager.email,
        actorName: 'Mo Manager',
        actorRole: UserRole.FACILITY_MANAGER,
        action: ActivityAction.WORK_ORDER_COMPLETED,
        entityType: ActivityEntityType.WORK_ORDER,
        entityId: '33333333-3333-4333-8333-333333333333',
        buildingId: manager.buildingId,
      });
    });

    it('redacts credentials from the stored values', () => {
      const data = service.prepare(
        buildInput({
          previousValues: { password: 'old-hash' },
          newValues: { password: 'new-hash', refreshToken: 'token-value' },
        }),
      );

      expect(JSON.stringify(data)).not.toContain('old-hash');
      expect(JSON.stringify(data)).not.toContain('new-hash');
      expect(JSON.stringify(data)).not.toContain('token-value');
      expect(data.newValues).toEqual({
        password: '[REDACTED]',
        refreshToken: '[REDACTED]',
      });
    });

    it('attributes an anonymous event without inventing an actor id', () => {
      const data = service.prepare(
        buildInput({
          actor: null,
          actorSnapshot: { email: 'unknown@example.com' },
          action: ActivityAction.AUTH_LOGIN_FAILED,
          entityType: ActivityEntityType.USER,
          entityId: null,
        }),
      );

      expect(data.actorId).toBeNull();
      expect(data.actorEmail).toBe('unknown@example.com');
      expect(data.actorRole).toBeNull();
    });

    it('reads the client IP and user agent from the request context', () => {
      const data = runWithRequestAuditContext(
        { ipAddress: '196.25.1.10', userAgent: 'Mozilla/5.0 Test' },
        () => service.prepare(buildInput()),
      );

      expect(data.ipAddress).toBe('196.25.1.10');
      expect(data.userAgent).toBe('Mozilla/5.0 Test');
    });

    it('lets an explicit value win over the request context', () => {
      const data = runWithRequestAuditContext(
        { ipAddress: '196.25.1.10', userAgent: 'Mozilla/5.0 Test' },
        () => service.prepare(buildInput({ ipAddress: '10.0.0.5' })),
      );

      expect(data.ipAddress).toBe('10.0.0.5');
    });

    it('bounds the description to the column width', () => {
      const data = service.prepare(buildInput({ description: 'x'.repeat(800) }));

      expect((data.description as string).length).toBe(500);
    });

    it('leaves empty payloads out instead of storing an empty object', () => {
      const data = service.prepare(buildInput({ previousValues: {} }));

      expect(data.previousValues).toBeUndefined();
    });
  });

  describe('record', () => {
    it('writes one row', async () => {
      await service.record(buildInput());

      expect(prisma.activityLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: ActivityAction.WORK_ORDER_COMPLETED,
        }),
      });
    });

    it('does not fail the caller when a best-effort write fails', async () => {
      prisma.activityLog.create.mockRejectedValueOnce(new Error('database down'));

      await expect(
        service.recordBestEffort(buildInput()),
      ).resolves.toBeUndefined();
    });

    it('skips an empty batch', async () => {
      await service.recordMany([]);

      expect(prisma.activityLog.createMany).not.toHaveBeenCalled();
    });
  });
});
