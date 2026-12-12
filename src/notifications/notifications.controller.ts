import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import {
  MarkAllReadResponseDto,
  NotificationDto,
  NotificationPageDto,
} from './dto/notification-response.dto.js';
import { QueryNotificationsDto } from './dto/query-notifications.dto.js';
import {
  NotificationsService,
  type PaginatedNotifications,
} from './notifications.service.js';

const uuidParam = new ParseUUIDPipe({ version: '4' });

const ALL_ROLES = [
  UserRole.ADMIN,
  UserRole.FACILITY_MANAGER,
  UserRole.TECHNICIAN,
  UserRole.REQUESTER,
] as const;

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'List your notifications',
    description:
      'Always scoped to the authenticated user: there is no way to read another account’s inbox, not even as an administrator. Filters by read state, type and channel; each notification carries the status of its per-channel deliveries.',
  })
  @ApiOkResponse({ description: 'A page of notifications plus unread count.', type: NotificationPageDto })
  @ApiBadRequestResponse({ description: 'Invalid filter or pagination values.' })
  findAll(
    @Query() query: QueryNotificationsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedNotifications> {
    return this.notificationsService.findAll(query, actor);
  }

  @Get('unread')
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'List your unread notifications',
    description: 'The unread inbox, newest first.',
  })
  @ApiOkResponse({ description: 'A page of unread notifications.', type: NotificationPageDto })
  findUnread(
    @Query() query: QueryNotificationsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedNotifications> {
    return this.notificationsService.findUnread(query, actor);
  }

  @Patch('read-all')
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'Mark every notification as read',
    description: 'Returns how many notifications changed, so a repeated call answers 0.',
  })
  @ApiOkResponse({ description: 'The number of notifications marked as read.', type: MarkAllReadResponseDto })
  markAllAsRead(
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<{ updated: number }> {
    return this.notificationsService.markAllAsRead(actor);
  }

  @Get(':id')
  @Roles(...ALL_ROLES)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Get one of your notifications',
    description:
      'Another account’s notification answers 404, not 403: the API does not confirm that an id it will not show you exists.',
  })
  @ApiOkResponse({ description: 'The notification.', type: NotificationDto })
  @ApiBadRequestResponse({ description: 'The id is not a UUID.' })
  @ApiNotFoundResponse({ description: 'No such notification for this account.' })
  @ApiForbiddenResponse({ description: 'The caller is not authenticated.' })
  findOne(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<NotificationDto> {
    return this.notificationsService.findOne(id, actor);
  }

  @Patch(':id/read')
  @Roles(...ALL_ROLES)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Mark one notification as read',
    description: 'Idempotent: reading it twice keeps the original read timestamp.',
  })
  @ApiOkResponse({ description: 'The updated notification.', type: NotificationDto })
  @ApiBadRequestResponse({ description: 'The id is not a UUID.' })
  @ApiNotFoundResponse({ description: 'No such notification for this account.' })
  markAsRead(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<NotificationDto> {
    return this.notificationsService.markAsRead(id, actor);
  }

  @Delete(':id')
  @Roles(...ALL_ROLES)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Delete one of your notifications',
    description: 'Removes the notification and its delivery records.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiBadRequestResponse({ description: 'The id is not a UUID.' })
  @ApiNotFoundResponse({ description: 'No such notification for this account.' })
  remove(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<void> {
    return this.notificationsService.remove(id, actor);
  }
}
