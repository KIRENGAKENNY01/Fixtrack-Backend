import {
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { ActivityEntityType } from '../common/enums/activity-entity-type.enum.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import {
  ActivityLogsService,
  type PaginatedActivityLogs,
} from './activity-logs.service.js';
import {
  ActivityLogDto,
  ActivityLogPageDto,
} from './dto/activity-log-response.dto.js';
import { QueryActivityLogsDto } from './dto/query-activity-logs.dto.js';

const uuidParam = new ParseUUIDPipe({ version: '4' });

/**
 * Read-only on purpose: there is no POST, PATCH or DELETE. The audit trail is
 * written by the domain services, inside the transaction that performs the
 * change, and is never editable through the API.
 */
@ApiTags('Activity Logs')
@ApiBearerAuth()
@Controller('activity-logs')
@Roles(UserRole.ADMIN, UserRole.FACILITY_MANAGER, UserRole.TECHNICIAN, UserRole.REQUESTER)
export class ActivityLogsController {
  constructor(private readonly activityLogsService: ActivityLogsService) {}

  @Get()
  @ApiOperation({
    summary: 'List activity logs',
    description:
      'Newest first, paginated and filterable. ADMIN sees the whole platform; a FACILITY_MANAGER only the buildings they run. Technicians and requesters have no access.',
  })
  @ApiOkResponse({ description: 'A page of audit rows.', type: ActivityLogPageDto })
  @ApiBadRequestResponse({ description: 'Invalid filter, date range or pagination values.' })
  @ApiForbiddenResponse({ description: 'The caller may not read audit logs, or the building is outside their scope.' })
  findAll(
    @Query() query: QueryActivityLogsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedActivityLogs> {
    return this.activityLogsService.findAll(query, actor);
  }

  // The literal routes are declared before `:id`, so "entity" is not parsed as
  // an id.

  @Get('entity/:entityType/:entityId')
  @ApiParam({ name: 'entityType', enum: Object.values(ActivityEntityType) })
  @ApiParam({ name: 'entityId', format: 'uuid' })
  @ApiOperation({
    summary: 'List the activity of one record',
    description:
      'The full history of a user, building, maintenance request or work order, newest first. Filters and pagination apply.',
  })
  @ApiOkResponse({ description: 'A page of audit rows for the record.', type: ActivityLogPageDto })
  @ApiBadRequestResponse({ description: 'Unknown entity type, invalid id or invalid filter.' })
  @ApiForbiddenResponse({ description: 'The caller may not read audit logs.' })
  findForEntity(
    @Param('entityType', new ParseEnumPipe(ActivityEntityType))
    entityType: ActivityEntityType,
    @Param('entityId', uuidParam) entityId: string,
    @Query() query: QueryActivityLogsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedActivityLogs> {
    return this.activityLogsService.findForEntity(entityType, entityId, query, actor);
  }

  @Get('user/:userId')
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOperation({
    summary: 'List what one account did',
    description:
      'Rows the given account performed. A facility manager still sees only the buildings they run, so this cannot be used to read across buildings.',
  })
  @ApiOkResponse({ description: 'A page of audit rows performed by the account.', type: ActivityLogPageDto })
  @ApiBadRequestResponse({ description: 'The id is not a UUID or a filter is invalid.' })
  @ApiForbiddenResponse({ description: 'The caller may not read audit logs.' })
  findForUser(
    @Param('userId', uuidParam) userId: string,
    @Query() query: QueryActivityLogsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedActivityLogs> {
    return this.activityLogsService.findForUser(userId, query, actor);
  }

  @Get('building/:buildingId')
  @ApiParam({ name: 'buildingId', format: 'uuid' })
  @ApiOperation({
    summary: 'List the activity of one building',
    description:
      'Everything recorded against the building. A facility manager may only read a building they run; anything else is refused with 403.',
  })
  @ApiOkResponse({ description: 'A page of audit rows for the building.', type: ActivityLogPageDto })
  @ApiBadRequestResponse({ description: 'The id is not a UUID or a filter is invalid.' })
  @ApiForbiddenResponse({ description: 'The building is outside the caller’s scope.' })
  findForBuilding(
    @Param('buildingId', uuidParam) buildingId: string,
    @Query() query: QueryActivityLogsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedActivityLogs> {
    return this.activityLogsService.findForBuilding(buildingId, query, actor);
  }

  @Get(':id')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'Get one activity log' })
  @ApiOkResponse({ description: 'The audit row.', type: ActivityLogDto })
  @ApiBadRequestResponse({ description: 'The id is not a UUID.' })
  @ApiNotFoundResponse({ description: 'No such activity log.' })
  @ApiForbiddenResponse({ description: 'The row belongs to a building outside the caller’s scope.' })
  findOne(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<ActivityLogDto> {
    return this.activityLogsService.findOne(id, actor);
  }
}
