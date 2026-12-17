import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { MessageResponseDto } from '../common/dto/message-response.dto.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { PublicUserDto } from '../users/dto/public-user.dto.js';
import { AuthService, type AuthResult } from './auth.service.js';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from './decorators/current-user.decorator.js';
import { Public } from './decorators/public.decorator.js';
import { AuthResponseDto } from './dto/auth-response.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { LogoutDto } from './dto/logout.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { SignupBuildingDto } from './dto/signup-building.dto.js';
import {
  ResendVerificationDto,
  VerifyEmailDto,
} from './dto/verify-email.dto.js';
import { durationToMilliseconds } from '../common/utils/duration.util.js';

const ACCESS_COOKIE = 'fixtrack_access';
const REFRESH_COOKIE = 'fixtrack_refresh';

function cookieValue(request: Request, name: string): string | undefined {
  const value = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return value ? decodeURIComponent(value.slice(name.length + 1)) : undefined;
}

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 3 } })
  @Post('register')
  @ApiOperation({
    summary: 'Register a new user',
    description:
      'Creates a REQUESTER account. Role and status cannot be chosen by the client. The optional buildingName places the account in an existing building; sign-up never creates one.',
  })
  @ApiCreatedResponse({
    description: 'Account created; a verification code has been sent.',
    type: MessageResponseDto,
  })
  @ApiBadRequestResponse({ description: 'Validation failed.' })
  @ApiConflictResponse({
    description: 'The email address is already registered.',
  })
  register(@Body() dto: RegisterDto): Promise<{ message: string }> {
    return this.authService.register(dto);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  verifyEmail(@Body() dto: VerifyEmailDto): Promise<{ message: string }> {
    return this.authService.verifyEmail(dto);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 3 } })
  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  resendVerification(
    @Body() dto: ResendVerificationDto,
  ): Promise<{ message: string }> {
    return this.authService.resendVerification(dto);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 3 } })
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send a password reset email when the account exists',
  })
  @ApiOkResponse({ description: 'A generic response that does not disclose whether the email exists.' })
  forgotPassword(@Body() dto: ForgotPasswordDto): Promise<{ message: string }> {
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Set a new password using a single-use email token' })
  @ApiOkResponse({ description: 'The password was reset.' })
  resetPassword(@Body() dto: ResetPasswordDto): Promise<{ message: string }> {
    return this.authService.resetPassword(dto);
  }

  @Public()
  @Get('buildings')
  @ApiOperation({
    summary: 'List the buildings available at sign-up',
    description:
      'Public: the names and codes a new requester can choose from. Send the chosen name as buildingName to POST /auth/register. Addresses and members are not exposed.',
  })
  @ApiOkResponse({ description: 'The buildings.', type: [SignupBuildingDto] })
  listBuildings(): Promise<SignupBuildingDto[]> {
    return this.authService.listSignupBuildings();
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in',
    description:
      'Returns tokens for API clients. The FixTrack browser opts into HttpOnly cookies. Inactive, suspended and unverified accounts are refused.',
  })
  @ApiOkResponse({
    description: 'Access and refresh tokens.',
    type: AuthResponseDto,
  })
  @ApiBadRequestResponse({ description: 'Validation failed.' })
  @ApiUnauthorizedResponse({ description: 'Invalid email or password.' })
  @ApiForbiddenResponse({
    description: 'The account is not allowed to sign in.',
  })
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Partial<AuthResult>> {
    const result = await this.authService.login(dto);
    if (request.headers['x-fixtrack-auth'] === 'cookie') {
      this.setAuthCookies(response, result);
      return { user: result.user };
    }
    return result;
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate a refresh token',
    description:
      'Spends the supplied refresh token and returns a new token pair. Reusing a spent token revokes every session of that user.',
  })
  @ApiOkResponse({ description: 'A new token pair.', type: AuthResponseDto })
  @ApiBadRequestResponse({ description: 'Validation failed.' })
  @ApiUnauthorizedResponse({
    description: 'The refresh token is invalid, expired or already used.',
  })
  async refresh(
    @Body() dto: RefreshTokenDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Partial<AuthResult>> {
    const cookieMode = request.headers['x-fixtrack-auth'] === 'cookie';
    const refreshToken = cookieMode
      ? cookieValue(request, REFRESH_COOKIE)
      : dto.refreshToken;
    if (!refreshToken)
      throw new UnauthorizedException('Refresh token is missing');
    const result = await this.authService.refresh({ refreshToken });
    if (cookieMode) {
      this.setAuthCookies(response, result);
      return { user: result.user };
    }
    return result;
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Sign out',
    description:
      'Revokes the supplied refresh token, or every active session when none is supplied.',
  })
  @ApiOkResponse({ description: 'Sessions revoked.', type: MessageResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token.' })
  @ApiForbiddenResponse({
    description: 'The refresh token belongs to another user.',
  })
  logout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: LogoutDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MessageResponseDto> {
    const result = this.authService.logout(user, {
      ...dto,
      refreshToken: cookieValue(request, REFRESH_COOKIE) ?? dto.refreshToken,
    });
    this.clearAuthCookies(response);
    return result;
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get the authenticated profile' })
  @ApiOkResponse({ description: 'The current user.', type: PublicUserDto })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token.' })
  me(@CurrentUser() user: AuthenticatedUser): Promise<PublicUserDto> {
    return this.authService.getCurrentUser(user);
  }

  private setAuthCookies(response: Response, result: AuthResult): void {
    const secure = process.env.NODE_ENV === 'production';
    const common = {
      httpOnly: true,
      secure,
      sameSite: 'lax' as const,
      path: '/',
    };
    response.cookie(ACCESS_COOKIE, result.accessToken, {
      ...common,
      maxAge: result.accessTokenExpiresIn * 1000,
    });
    const refreshTtl = process.env.JWT_REFRESH_TOKEN_EXPIRATION ?? '7d';
    response.cookie(REFRESH_COOKIE, result.refreshToken, {
      ...common,
      maxAge: durationToMilliseconds(refreshTtl),
    });
  }

  private clearAuthCookies(response: Response): void {
    const common = {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax' as const,
      path: '/',
    };
    response.clearCookie(ACCESS_COOKIE, common);
    response.clearCookie(REFRESH_COOKIE, common);
  }
}
