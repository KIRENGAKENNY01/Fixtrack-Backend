import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Prisma } from '../generated/prisma/client.js';
import { AuditLogService } from '../activity-logs/audit-log.service.js';
import { userAuditValues } from '../activity-logs/audit-snapshots.js';
import { ActivityAction } from '../common/enums/activity-action.enum.js';
import { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import { UserStatus } from '../common/enums/user-status.enum.js';
import type {
  AccessTokenPayload,
  AuthenticatedUser,
} from '../common/interfaces/authenticated-user.interface.js';
import type { MessageResponseDto } from '../common/dto/message-response.dto.js';
import { isUniqueConstraintViolation } from '../common/prisma/prisma-errors.js';
import {
  publicUserSelect,
  toPublicUser,
  type PublicUser,
} from '../common/prisma/user-select.js';
import { durationToMilliseconds } from '../common/utils/duration.util.js';
import { hashPassword, verifyPassword } from '../common/utils/password.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersService } from '../users/users.service.js';
import { FailedLoginTracker } from './failed-login-tracker.js';
import {
  EMAIL_SERVICE,
  type EmailService,
} from '../notifications/email/email.interface.js';
import type {
  VerifyEmailDto,
  ResendVerificationDto,
} from './dto/verify-email.dto.js';
import type { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import type { ResetPasswordDto } from './dto/reset-password.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { LogoutDto } from './dto/logout.dto.js';
import type { RefreshTokenDto } from './dto/refresh-token.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import type { SignupBuildingDto } from './dto/signup-building.dto.js';
import {
  generateRefreshToken,
  hashRefreshToken,
} from './refresh-token.util.js';

interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  accessTokenExpiresIn: number;
}

export interface AuthResult extends IssuedTokens {
  user: PublicUser;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
    private readonly audit: AuditLogService,
    @Optional() private readonly failedLoginTracker?: FailedLoginTracker,
    @Optional()
    @Inject(EMAIL_SERVICE)
    private readonly emailService?: EmailService,
  ) {}

  private get saltRounds(): number {
    return Number(
      this.configService.get<string | number>('BCRYPT_SALT_ROUNDS') ?? 12,
    );
  }

  private get accessTokenTtlMs(): number {
    return durationToMilliseconds(
      this.configService.getOrThrow<string>('JWT_ACCESS_TOKEN_EXPIRATION'),
    );
  }

  private get refreshTokenSecret(): string {
    return this.configService.getOrThrow<string>('JWT_REFRESH_SECRET');
  }

  private get refreshTokenTtlMs(): number {
    return durationToMilliseconds(
      this.configService.getOrThrow<string>('JWT_REFRESH_TOKEN_EXPIRATION'),
    );
  }

  /**
   * Public sign-up. The role is fixed to REQUESTER and remains pending until
   * the emailed one-time verification code has been confirmed;
   * incoming `role` or `status` fields are rejected by validation before they
   * reach this method. An existing building may be chosen by name; sign-up
   * never creates one.
   */
  async register(dto: RegisterDto): Promise<{ message: string }> {
    if (!this.emailService?.configured) {
      throw new ServiceUnavailableException('Email delivery is not configured');
    }
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const buildingId = await this.resolveBuildingId(dto.buildingName);
    const password = await hashPassword(dto.password, this.saltRounds);

    try {
      // A self-registered account is attributable even without an actor: the
      // attempted email is kept as the actor snapshot.
      const created = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            firstName: dto.firstName,
            lastName: dto.lastName,
            email: dto.email,
            password,
            phoneNumber: dto.phoneNumber ?? null,
            buildingId,
            role: UserRole.REQUESTER,
            status: UserStatus.PENDING_VERIFICATION,
            emailVerified: false,
          },
          select: publicUserSelect,
        });

        await tx.activityLog.create({
          data: this.audit.prepare({
            actor: null,
            actorSnapshot: { id: created.id, email: created.email, name: null },
            action: ActivityAction.AUTH_REGISTERED,
            entityType: ActivityEntityType.USER,
            entityId: created.id,
            buildingId: created.buildingId,
            description: `Self-registered account ${created.email}`,
            newValues: userAuditValues(created),
            metadata: { source: 'public sign-up' },
          }),
        });

        const code = this.createVerificationCode();
        await tx.emailVerificationCode.create({
          data: {
            userId: created.id,
            codeHash: this.hashVerificationCode(created.id, code),
            expiresAt: new Date(Date.now() + 10 * 60_000),
          },
        });

        return { user: created, code };
      });
      await this.sendVerificationCode(created.user.email, created.code);
      return {
        message: 'Account created. Check your email for the verification code.',
      };
    } catch (error) {
      // Two concurrent registrations can pass the check above; the unique
      // index is the real arbiter.
      if (isUniqueConstraintViolation(error)) {
        throw new ConflictException(
          'An account with this email already exists',
        );
      }
      throw error;
    }
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (!user || user.role !== UserRole.REQUESTER || user.emailVerified) {
      throw new BadRequestException(
        'The verification code is invalid or expired',
      );
    }
    const challenge = await this.prisma.emailVerificationCode.findFirst({
      where: {
        userId: user.id,
        consumedAt: null,
        expiresAt: { gt: new Date() },
        attempts: { lt: 5 },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge)
      throw new BadRequestException(
        'The verification code is invalid or expired',
      );
    const expected = Buffer.from(challenge.codeHash, 'hex');
    const actual = Buffer.from(
      this.hashVerificationCode(user.id, dto.code),
      'hex',
    );
    if (
      expected.length !== actual.length ||
      !timingSafeEqual(expected, actual)
    ) {
      await this.prisma.emailVerificationCode.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException(
        'The verification code is invalid or expired',
      );
    }
    await this.prisma.$transaction([
      this.prisma.emailVerificationCode.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: user.id },
        data: { emailVerified: true, status: UserStatus.ACTIVE },
      }),
    ]);
    return { message: 'Email verified. You can now sign in.' };
  }

  async resendVerification(
    dto: ResendVerificationDto,
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    const generic = {
      message:
        'If the account is awaiting verification, a new code has been sent.',
    };
    if (!user || user.role !== UserRole.REQUESTER || user.emailVerified)
      return generic;
    if (!this.emailService?.configured)
      throw new ServiceUnavailableException('Email delivery is not configured');
    const latest = await this.prisma.emailVerificationCode.findFirst({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
    });
    if (latest && Date.now() - latest.createdAt.getTime() < 60_000) {
      throw new HttpException(
        'Wait one minute before requesting another code.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const code = this.createVerificationCode();
    await this.prisma.emailVerificationCode.create({
      data: {
        userId: user.id,
        codeHash: this.hashVerificationCode(user.id, code),
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });
    await this.sendVerificationCode(user.email, code);
    return generic;
  }

  async forgotPassword(
    dto: ForgotPasswordDto,
  ): Promise<{ message: string }> {
    const generic = {
      message:
        'If an account exists for that email, password reset instructions have been sent.',
    };
    const frontendUrl = this.configService.get<string>('FRONTEND_URL');
    if (!this.emailService?.configured || !frontendUrl) {
      const missing = [
        !this.emailService?.configured ? 'RESEND_API_KEY or MAIL_FROM' : null,
        !frontendUrl ? 'FRONTEND_URL' : null,
      ].filter(Boolean);
      this.logger.error(`Password reset configuration missing ${missing.join(', ')}.`);
      throw new ServiceUnavailableException(
        'Password reset email delivery is not configured',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true, email: true, deletedAt: true },
    });
    if (!user || user.deletedAt) return generic;

    const token = randomBytes(32).toString('hex');
    const tokenHash = this.hashPasswordResetToken(token);
    await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(Date.now() + 30 * 60_000),
        },
      });
    });

    const resetUrl = new URL('/reset-password', frontendUrl);
    resetUrl.searchParams.set('token', token);
    try {
      const delivery = await this.emailService.send({
        to: user.email,
        subject: 'Reset your FixTrack password',
        text: `Use this link to reset your FixTrack password: ${resetUrl.toString()}\nThe link expires in 30 minutes and can only be used once. If you did not request this, you can ignore this email.`,
        html: `<p>We received a request to reset your FixTrack password.</p><p><a href="${resetUrl.toString()}">Reset your password</a></p><p>This link expires in 30 minutes and can only be used once. If you did not request this, you can ignore this email.</p>`,
      });
      if (delivery.status !== 'sent') {
        throw new Error('Email delivery is unavailable');
      }
    } catch (error) {
      await this.prisma.passwordResetToken.updateMany({
        where: { tokenHash, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      this.logger.error(
        `Password reset email delivery failed: ${error instanceof Error ? error.message : 'unknown transport error'}`,
      );
    }

    return generic;
  }

  async resetPassword(
    dto: ResetPasswordDto,
  ): Promise<{ message: string }> {
    const tokenHash = this.hashPasswordResetToken(dto.token);
    const now = new Date();
    const password = await hashPassword(dto.password, this.saltRounds);

    const user = await this.prisma.$transaction(async (tx) => {
      const resetToken = await tx.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });
      if (
        !resetToken ||
        resetToken.consumedAt ||
        resetToken.expiresAt.getTime() <= now.getTime() ||
        resetToken.user.deletedAt
      ) {
        throw new BadRequestException(
          'This password reset link is invalid or expired.',
        );
      }

      const claimed = await tx.passwordResetToken.updateMany({
        where: {
          id: resetToken.id,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException(
          'This password reset link is invalid or expired.',
        );
      }

      await tx.user.update({
        where: { id: resetToken.userId },
        data: { password },
      });
      await tx.refreshToken.updateMany({
        where: { userId: resetToken.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      return resetToken.user;
    });

    await this.audit.recordBestEffort({
      actor: null,
      actorSnapshot: {
        id: user.id,
        email: user.email,
        name: `${user.firstName} ${user.lastName}`.trim(),
        role: user.role,
      },
      action: ActivityAction.AUTH_PASSWORD_CHANGED,
      entityType: ActivityEntityType.USER,
      entityId: user.id,
      buildingId: user.buildingId,
      description: `Password reset completed for ${user.email}`,
      metadata: { method: 'email-reset' },
    });

    return { message: 'Password reset successfully. You can now sign in.' };
  }

  private hashPasswordResetToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private createVerificationCode(): string {
    return String(randomInt(100_000, 1_000_000));
  }

  private hashVerificationCode(userId: string, code: string): string {
    return createHmac(
      'sha256',
      this.configService.getOrThrow<string>('JWT_SECRET'),
    )
      .update(`${userId}:${code}`)
      .digest('hex');
  }

  private async sendVerificationCode(
    email: string,
    code: string,
  ): Promise<void> {
    const result = await this.emailService!.send({
      to: email,
      subject: 'Verify your FixTrack account',
      text: `Your FixTrack verification code is ${code}. It expires in 10 minutes.`,
      html: `<p>Your FixTrack verification code is <strong>${code}</strong>.</p><p>It expires in 10 minutes.</p>`,
    });
    if (result.status !== 'sent')
      throw new ServiceUnavailableException('Email delivery is not configured');
  }

  /** Backs the public building picker on the sign-up form. */
  async listSignupBuildings(): Promise<SignupBuildingDto[]> {
    return this.prisma.building.findMany({
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    });
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    if (await this.failedLoginTracker?.isLocked(dto.email)) {
      throw new HttpException(
        'Too many failed sign-in attempts. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.usersService.findByEmailWithPassword(dto.email);

    // Runs a bcrypt comparison even when no account matches, so the response
    // time does not disclose which emails are registered.
    const passwordMatches = await verifyPassword(
      dto.password,
      user?.password,
      this.saltRounds,
    );

    if (!user || !passwordMatches || user.deletedAt) {
      // The response stays deliberately vague; the audit row keeps the reason
      // for the administrators who investigate a run of failures.
      await this.failedLoginTracker?.recordFailure(dto.email);
      await this.audit.recordBestEffort({
        actor: null,
        // A failed attempt is not attributed to the account it targeted, but
        // the attempted email is retained so the pattern is visible.
        actorSnapshot: { id: null, email: dto.email, name: null, role: null },
        action: ActivityAction.AUTH_LOGIN_FAILED,
        entityType: ActivityEntityType.USER,
        entityId: user?.id ?? null,
        buildingId: user?.buildingId ?? null,
        description: `Failed sign-in attempt for ${dto.email}`,
        metadata: {
          reason: !user
            ? 'UNKNOWN_EMAIL'
            : user.deletedAt
              ? 'ACCOUNT_DELETED'
              : 'INVALID_PASSWORD',
        },
      });

      throw new UnauthorizedException('Invalid email or password');
    }

    try {
      this.assertAccountCanAuthenticate(user);
    } catch (error) {
      await this.failedLoginTracker?.recordFailure(dto.email);
      await this.audit.recordBestEffort({
        actor: null,
        actorSnapshot: { id: user.id, email: user.email, role: user.role },
        action: ActivityAction.AUTH_LOGIN_FAILED,
        entityType: ActivityEntityType.USER,
        entityId: user.id,
        buildingId: user.buildingId,
        description: `Refused sign-in for ${user.email}`,
        metadata: { reason: 'ACCOUNT_NOT_ACTIVE', status: user.status },
      });

      throw error;
    }

    await this.failedLoginTracker?.reset(dto.email);
    const tokens = await this.issueTokens(user);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    // Best effort on purpose: a full audit table must not turn a valid
    // sign-in into a 500.
    await this.audit.recordBestEffort({
      actor: user,
      action: ActivityAction.AUTH_LOGIN_SUCCEEDED,
      entityType: ActivityEntityType.USER,
      entityId: user.id,
      buildingId: user.buildingId,
      description: `Signed in as ${user.email}`,
      metadata: { method: 'password' },
    });

    return { ...tokens, user: toPublicUser(user) };
  }

  /**
   * Exchanges a refresh token for a new pair. The presented token is spent in
   * the same transaction that stores its replacement, and a replayed token
   * revokes the whole session family.
   */
  async refresh(dto: RefreshTokenDto): Promise<AuthResult> {
    const tokenHash = hashRefreshToken(
      dto.refreshToken,
      this.refreshTokenSecret,
    );
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!stored) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (stored.revokedAt) {
      await this.revokeAllSessions(stored.userId);
      throw new UnauthorizedException('Refresh token has already been used');
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Refresh token has expired');
    }

    if (stored.user.deletedAt) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    this.assertAccountCanAuthenticate(stored.user);

    const rotated = await this.rotateRefreshToken(stored, stored.user);

    return { ...rotated, user: toPublicUser(stored.user) };
  }

  async logout(
    actor: AuthenticatedUser,
    dto: LogoutDto,
  ): Promise<MessageResponseDto> {
    if (dto.refreshToken) {
      const tokenHash = hashRefreshToken(
        dto.refreshToken,
        this.refreshTokenSecret,
      );
      const stored = await this.prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { userId: true },
      });

      if (stored && stored.userId !== actor.id) {
        throw new ForbiddenException(
          'This refresh token does not belong to you',
        );
      }

      await this.prisma.refreshToken.updateMany({
        where: { tokenHash, userId: actor.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    } else {
      await this.revokeAllSessions(actor.id);
    }

    await this.audit.recordBestEffort({
      actor,
      action: ActivityAction.AUTH_LOGOUT,
      entityType: ActivityEntityType.USER,
      entityId: actor.id,
      buildingId: actor.buildingId ?? null,
      description: `Signed out ${actor.email}`,
      metadata: {
        scope: dto.refreshToken ? 'single-session' : 'all-sessions',
      },
    });

    return { message: 'Logged out successfully' };
  }

  async getCurrentUser(actor: AuthenticatedUser): Promise<PublicUser> {
    return this.usersService.getOwnProfile(actor);
  }

  /**
   * Sign-up is the only moment a requester names their own building: they pick
   * from the buildings that already exist. Afterwards, membership stays an
   * administrative decision (see UsersService).
   */
  private async resolveBuildingId(
    buildingName: string | null | undefined,
  ): Promise<string | null> {
    const name = buildingName?.trim();

    if (!name) {
      return null;
    }

    const building = await this.prisma.building.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    if (!building) {
      throw new BadRequestException(
        `No building named "${name}" exists. Choose one of the buildings returned by GET /auth/buildings.`,
      );
    }

    return building.id;
  }

  private async issueTokens(
    user: Pick<Prisma.UserModel, 'id' | 'email' | 'role'>,
  ): Promise<IssuedTokens> {
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
    } satisfies AccessTokenPayload);

    const { token, tokenHash } = generateRefreshToken(this.refreshTokenSecret);
    await this.prisma.refreshToken.create({
      data: {
        tokenHash,
        userId: user.id,
        expiresAt: new Date(Date.now() + this.refreshTokenTtlMs),
      },
    });

    return {
      accessToken,
      refreshToken: token,
      tokenType: 'Bearer',
      accessTokenExpiresIn: Math.floor(this.accessTokenTtlMs / 1000),
    };
  }

  private async rotateRefreshToken(
    stored: { id: string; userId: string },
    user: Prisma.UserModel,
  ): Promise<IssuedTokens> {
    const { token, tokenHash } = generateRefreshToken(this.refreshTokenSecret);
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
    } satisfies AccessTokenPayload);

    await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedByTokenHash: tokenHash },
      });

      if (revoked.count === 0) {
        // Another request spent this token first: treat it as a replay.
        throw new UnauthorizedException('Refresh token has already been used');
      }

      await tx.refreshToken.create({
        data: {
          tokenHash,
          userId: stored.userId,
          expiresAt: new Date(Date.now() + this.refreshTokenTtlMs),
        },
      });
    });

    return {
      accessToken,
      refreshToken: token,
      tokenType: 'Bearer',
      accessTokenExpiresIn: Math.floor(this.accessTokenTtlMs / 1000),
    };
  }

  private assertAccountCanAuthenticate(user: Prisma.UserModel): void {
    switch (user.status) {
      case UserStatus.ACTIVE:
        return;
      case UserStatus.PENDING_VERIFICATION:
        throw new ForbiddenException('Your account is pending verification');
      case UserStatus.INACTIVE:
        throw new ForbiddenException('Your account has been deactivated');
      case UserStatus.SUSPENDED:
        throw new ForbiddenException('Your account has been suspended');
    }
  }

  private async revokeAllSessions(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
