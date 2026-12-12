import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type {
  AccessTokenPayload,
  AuthenticatedUser,
} from '../../common/interfaces/authenticated-user.interface.js';
import { UserRole } from '../../common/enums/user-role.enum.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { UsersService } from '../../users/users.service.js';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    configService: ConfigService,
    private readonly usersService: UsersService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: (request) =>
        ExtractJwt.fromAuthHeaderAsBearerToken()(request) ??
        request.headers.cookie?.split(';').map((part: string) => part.trim())
          .find((part: string) => part.startsWith('fixtrack_access='))
          ?.slice('fixtrack_access='.length),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
      algorithms: ['HS256'],
      issuer: 'fixtrack-api',
    });
  }

  /**
   * Re-reads the user on every request, so a suspension, deletion or role
   * change takes effect immediately instead of when the token expires.
   */
  async validate(payload: AccessTokenPayload): Promise<AuthenticatedUser> {
    const user = await this.usersService.findActiveById(payload.sub);

    if (!user) {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    // A manager's scope is every building an administrator put them in charge
    // of, so it is read per request and follows a reassignment at once.
    const managedBuildingIds =
      user.role === UserRole.FACILITY_MANAGER
        ? (
            await this.prisma.building.findMany({
              where: { managerId: user.id },
              select: { id: true },
              orderBy: { name: 'asc' },
            })
          ).map((building) => building.id)
        : [];

    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      // Keep buildingId usable for a manager who has no home building yet.
      buildingId: user.buildingId ?? managedBuildingIds[0] ?? null,
      managedBuildingIds,
    };
  }
}


// Your current architecture
// 
// Incoming request
// JWT access token
//     || 
// JwtAuthGuard
// Validates the JWT using Passport
//     ||
// JwtStrategy
// Extracts user ID from token and loads current user
//     || 
// PostgreSQL
// Fetches user information and current role
//     ||
// request.user
// Authenticated user attached to the request
//     ||
// RolesGuard
// Checks whether user.role matches required roles
//     ||  
// Access decision
