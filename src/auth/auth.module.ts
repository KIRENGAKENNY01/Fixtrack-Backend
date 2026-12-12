import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, type JwtSignOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { UsersModule } from '../users/users.module.js';
import { EmailModule } from '../notifications/email/email.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { FailedLoginTracker } from './failed-login-tracker.js';
import { JwtStrategy } from './strategies/jwt.strategy.js';

@Module({
  imports: [
    PrismaModule,
    UsersModule,
    EmailModule,
    ActivityLogsModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.getOrThrow<string>('JWT_SECRET'),
        signOptions: {
          // A duration such as "15m"; jsonwebtoken types narrow this to its
          // own StringValue union, which a config string cannot satisfy.
          expiresIn: configService.getOrThrow<string>(
            'JWT_ACCESS_TOKEN_EXPIRATION',
          ) as JwtSignOptions['expiresIn'],
          algorithm: 'HS256',
          issuer: 'fixtrack-api',
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, FailedLoginTracker, JwtStrategy],
  exports: [JwtModule],
})
export class AuthModule {}
