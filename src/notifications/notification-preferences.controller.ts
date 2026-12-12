import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import {
  NotificationPreferencesResponseDto,
  UpdateNotificationPreferencesDto,
} from './dto/update-notification-preferences.dto.js';
import {
  NotificationPreferencesService,
  type NotificationPreferenceView,
} from './notification-preferences.service.js';

const ALL_ROLES = [
  UserRole.ADMIN,
  UserRole.FACILITY_MANAGER,
  UserRole.TECHNICIAN,
  UserRole.REQUESTER,
] as const;

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notification-preferences')
export class NotificationPreferencesController {
  constructor(
    private readonly preferencesService: NotificationPreferencesService,
  ) {}

  @Get()
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'Read your notification preferences',
    description:
      'Returns a row for every notification type. A type without a stored row shows the default (in-app and email both on).',
  })
  @ApiOkResponse({
    description: 'One preference per notification type.',
    type: NotificationPreferencesResponseDto,
  })
  findAll(
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<{ data: NotificationPreferenceView[] }> {
    return this.preferencesService
      .findAll(actor)
      .then((data) => ({ data }));
  }

  @Patch()
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'Update your notification preferences',
    description:
      'Batch upsert. A channel left out of an item keeps its stored value; a type left out of the batch is untouched entirely.',
  })
  @ApiOkResponse({
    description: 'The complete preference list after the change.',
    type: NotificationPreferencesResponseDto,
  })
  @ApiBadRequestResponse({ description: 'Validation failed: unknown type, duplicate type or no items.' })
  @ApiForbiddenResponse({ description: 'The caller is not authenticated.' })
  update(
    @Body() dto: UpdateNotificationPreferencesDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<{ data: NotificationPreferenceView[] }> {
    return this.preferencesService
      .update(dto, actor)
      .then((data) => ({ data }));
  }
}
