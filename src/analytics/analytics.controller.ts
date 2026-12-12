import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { AnalyticsService } from './analytics.service.js';
import {
  BuildingAnalyticsQueryDto,
  MaintenanceRequestAnalyticsQueryDto,
  OverviewQueryDto,
  TechnicianAnalyticsQueryDto,
  TrendAnalyticsQueryDto,
  WorkOrderAnalyticsQueryDto,
} from './dto/analytics-query.dto.js';
import {
  AnalyticsOverviewDto,
  BuildingAnalyticsDto,
  CategoryAnalyticsDto,
  MaintenanceRequestAnalyticsDto,
  PriorityAnalyticsDto,
  TechnicianAnalyticsDto,
  TrendAnalyticsDto,
  WorkOrderAnalyticsDto,
} from './dto/analytics-response.dto.js';

const ALL_ROLES = [
  UserRole.ADMIN,
  UserRole.FACILITY_MANAGER,
  UserRole.TECHNICIAN,
  UserRole.REQUESTER,
] as const;

/** Everyone who reports or triages maintenance requests. */
const REQUEST_AUDIENCE = [
  UserRole.ADMIN,
  UserRole.FACILITY_MANAGER,
  UserRole.REQUESTER,
] as const;

/** Everyone who executes or dispatches work orders. */
const WORK_ORDER_AUDIENCE = [
  UserRole.ADMIN,
  UserRole.FACILITY_MANAGER,
  UserRole.TECHNICIAN,
] as const;

const BUILDING_AUDIENCE = [
  UserRole.ADMIN,
  UserRole.FACILITY_MANAGER,
] as const;

const RANGE_DESCRIPTION =
  'Windows are inclusive and evaluated on createdAt in the requested timezone (default UTC). Use period=today|7d|30d|90d, or send from and to together for a custom range (a preset is ignored when both are present).';

@ApiTags('Analytics')
@ApiBearerAuth()
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('overview')
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'Dashboard overview',
    description: `Request and work order totals for the caller's scope. A technician sees work orders only and a requester sees requests only; the block they may not read is null, never zero. ${RANGE_DESCRIPTION}`,
  })
  @ApiOkResponse({ description: 'Scoped overview totals.', type: AnalyticsOverviewDto })
  @ApiBadRequestResponse({ description: 'Invalid period, timezone or date range.' })
  @ApiNotFoundResponse({ description: 'No such building.' })
  @ApiForbiddenResponse({ description: 'The building is outside the caller’s scope.' })
  overview(
    @Query() query: OverviewQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<AnalyticsOverviewDto> {
    return this.analyticsService.overview(query, actor);
  }

  @Get('maintenance-requests')
  @Roles(...REQUEST_AUDIENCE)
  @ApiOperation({
    summary: 'Maintenance request statistics',
    description: `Totals and the status breakdown. pending = OPEN + ON_HOLD, approved = IN_PROGRESS + RESOLVED, rejected = CLOSED without an assigned technician or a work order. ${RANGE_DESCRIPTION}`,
  })
  @ApiOkResponse({
    description: 'Request totals for the caller’s scope.',
    type: MaintenanceRequestAnalyticsDto,
  })
  @ApiBadRequestResponse({ description: 'Invalid filters or date range.' })
  @ApiForbiddenResponse({ description: 'A requester may only read their own requests.' })
  maintenanceRequests(
    @Query() query: MaintenanceRequestAnalyticsQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestAnalyticsDto> {
    return this.analyticsService.maintenanceRequests(query, actor);
  }

  @Get('work-orders')
  @Roles(...WORK_ORDER_AUDIENCE)
  @ApiOperation({
    summary: 'Work order statistics',
    description: `Totals, status and priority breakdowns, overdue count and average resolution time. overdue is derived: a passed deadline on a job that is neither COMPLETED nor CANCELLED. ${RANGE_DESCRIPTION}`,
  })
  @ApiOkResponse({
    description: 'Work order totals for the caller’s scope.',
    type: WorkOrderAnalyticsDto,
  })
  @ApiBadRequestResponse({ description: 'Invalid filters or date range.' })
  @ApiForbiddenResponse({ description: 'The technician is outside the caller’s scope.' })
  workOrders(
    @Query() query: WorkOrderAnalyticsQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderAnalyticsDto> {
    return this.analyticsService.workOrders(query, actor);
  }

  @Get('technicians')
  @Roles(...WORK_ORDER_AUDIENCE)
  @ApiOperation({
    summary: 'Technician performance',
    description: `One paginated row per technician: assigned, completed, pending, in progress and overdue counts, average resolution time and completion rate (completed / assigned × 100). A facility manager sees the technicians of their buildings; a technician sees only their own row. ${RANGE_DESCRIPTION}`,
  })
  @ApiOkResponse({
    description: 'A page of technician performance rows.',
    type: TechnicianAnalyticsDto,
  })
  @ApiBadRequestResponse({ description: 'Invalid sort, pagination or date range.' })
  @ApiForbiddenResponse({ description: 'The technician is outside the caller’s scope.' })
  technicians(
    @Query() query: TechnicianAnalyticsQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<TechnicianAnalyticsDto> {
    return this.analyticsService.technicians(query, actor);
  }

  @Get('categories')
  @Roles(...REQUEST_AUDIENCE)
  @ApiOperation({
    summary: 'Requests by maintenance category',
    description: `Every category is present, zero-filled and sorted by count. ${RANGE_DESCRIPTION}`,
  })
  @ApiOkResponse({
    description: 'Category distribution with each category’s share of the total.',
    type: CategoryAnalyticsDto,
  })
  @ApiBadRequestResponse({ description: 'Invalid filters or date range.' })
  categories(
    @Query() query: MaintenanceRequestAnalyticsQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<CategoryAnalyticsDto> {
    return this.analyticsService.categories(query, actor);
  }

  @Get('priorities')
  @Roles(...REQUEST_AUDIENCE)
  @ApiOperation({
    summary: 'Requests by priority',
    description: `Every priority is present, zero-filled and sorted by count. ${RANGE_DESCRIPTION}`,
  })
  @ApiOkResponse({
    description: 'Priority distribution with each priority’s share of the total.',
    type: PriorityAnalyticsDto,
  })
  @ApiBadRequestResponse({ description: 'Invalid filters or date range.' })
  priorities(
    @Query() query: MaintenanceRequestAnalyticsQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PriorityAnalyticsDto> {
    return this.analyticsService.priorities(query, actor);
  }

  @Get('buildings')
  @Roles(...BUILDING_AUDIENCE)
  @ApiOperation({
    summary: 'Building-level statistics',
    description: `A paginated page of buildings with request totals, work order counts, overdue count, average resolution time and the three most common request categories. Only buildings inside the caller’s scope are listed. ${RANGE_DESCRIPTION}`,
  })
  @ApiOkResponse({
    description: 'A page of building performance rows.',
    type: BuildingAnalyticsDto,
  })
  @ApiBadRequestResponse({ description: 'Invalid sort, pagination or date range.' })
  @ApiForbiddenResponse({ description: 'The building is outside the caller’s scope.' })
  buildings(
    @Query() query: BuildingAnalyticsQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<BuildingAnalyticsDto> {
    return this.analyticsService.buildings(query, actor);
  }

  @Get('trends')
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'Requests and work orders over time',
    description: `Zero-filled time series. requests counts requests created per bucket; workOrders counts jobs created and jobs completed per bucket (the completed series filters on completedAt). A technician gets work orders only and a requester gets requests only. Bare dates are local calendar days in the requested timezone.`,
  })
  @ApiOkResponse({ description: 'Bucketed time series.', type: TrendAnalyticsDto })
  @ApiBadRequestResponse({
    description: 'Invalid interval, timezone, date range, or more than 400 buckets.',
  })
  trends(
    @Query() query: TrendAnalyticsQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<TrendAnalyticsDto> {
    return this.analyticsService.trends(query, actor);
  }
}
