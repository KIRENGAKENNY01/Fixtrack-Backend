import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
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
import { BuildingsService } from './buildings.service.js';
import { AssignBuildingManagerDto } from './dto/assign-building-manager.dto.js';
import { BuildingDto } from './dto/building-response.dto.js';
import { CreateBuildingDto } from './dto/create-building.dto.js';

const uuidParam = new ParseUUIDPipe({ version: '4' });

@ApiTags('Buildings')
@ApiBearerAuth()
@Controller('buildings')
export class BuildingsController {
  constructor(private readonly buildingsService: BuildingsService) {}

  @Post()
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: 'Create a building',
    description:
      'Administrators create buildings and may name the FACILITY_MANAGER who runs one in the same call.',
  })
  @ApiCreatedResponse({ description: 'The created building.', type: BuildingDto })
  @ApiBadRequestResponse({ description: 'Validation failed or the manager is not an active FACILITY_MANAGER.' })
  @ApiConflictResponse({ description: 'The building code is already in use.' })
  @ApiForbiddenResponse({ description: 'The caller is not an administrator.' })
  create(
    @Body() dto: CreateBuildingDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<BuildingDto> {
    return this.buildingsService.create(dto, actor);
  }

  @Get()
  @ApiOperation({
    summary: 'List buildings',
    description:
      'Administrators see every building, a facility manager the buildings they run, and other roles their own building. Each entry includes the assigned manager.',
  })
  @ApiOkResponse({ description: 'The buildings in scope.', type: [BuildingDto] })
  findAll(@CurrentUser() actor: AuthenticatedUser): Promise<BuildingDto[]> {
    return this.buildingsService.findAll(actor);
  }

  @Get(':id')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Get one building with its counts',
    description:
      'The building details plus the number of users, technicians, facility managers, requests and work orders. Scoped: a manager sees only a building they run, everyone else their own building.',
  })
  @ApiOkResponse({ description: 'The building.', type: BuildingDto })
  @ApiNotFoundResponse({ description: 'No such building.' })
  @ApiForbiddenResponse({ description: 'The building is outside the caller’s scope.' })
  findOne(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.buildingsService.findOne(id, actor);
  }

  @Patch(':id/manager')
  @Roles(UserRole.ADMIN)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Assign the facility manager of a building',
    description:
      'Send the id of an active FACILITY_MANAGER account, or null to leave the building without a manager. The assignment is stored on the building and applies to the manager’s scope from their next request.',
  })
  @ApiOkResponse({ description: 'The updated building.', type: BuildingDto })
  @ApiBadRequestResponse({ description: 'The account is not an active FACILITY_MANAGER.' })
  @ApiNotFoundResponse({ description: 'No such building.' })
  @ApiForbiddenResponse({ description: 'The caller is not an administrator.' })
  assignManager(
    @Param('id', uuidParam) id: string,
    @Body() dto: AssignBuildingManagerDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<BuildingDto> {
    return this.buildingsService.assignManager(id, dto, actor);
  }
}
