import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaintenanceCategory } from '../../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../../common/enums/maintenance-status.enum.js';
import { UserRole } from '../../common/enums/user-role.enum.js';
import { WorkOrderStatus } from '../../common/enums/work-order-status.enum.js';

/** Documentation shapes only — the service returns Prisma projections. */

export class WorkOrderUserSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Thabo' })
  firstName!: string;

  @ApiProperty({ example: 'Dlamini' })
  lastName!: string;

  @ApiProperty({ example: 'tech@fixtrack.local' })
  email!: string;

  @ApiProperty({ enum: Object.values(UserRole), example: UserRole.TECHNICIAN })
  role!: UserRole;
}

export class WorkOrderBuildingSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Maple Tower' })
  name!: string;

  @ApiProperty({ example: 'MPL' })
  code!: string;
}

export class WorkOrderRequestSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Leaking pipe in the ground-floor bathroom' })
  title!: string;

  @ApiProperty({ enum: Object.values(MaintenanceStatus) })
  status!: MaintenanceStatus;

  @ApiProperty({ enum: Object.values(MaintenanceCategory) })
  category!: MaintenanceCategory;
}

export class WorkOrderImageDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    example: '/work-orders/6f1e.../images/2c9a.../content',
    description: 'Authorised API path; never a filesystem path.',
  })
  imageUrl!: string;

  @ApiProperty({ example: 'joint-before-repair.jpg' })
  originalFilename!: string;

  @ApiProperty({ example: 'image/jpeg' })
  mimeType!: string;

  @ApiProperty({ example: 184320 })
  fileSize!: number;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;
}

export class WorkOrderDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  maintenanceRequestId!: string;

  @ApiProperty({ format: 'uuid' })
  buildingId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  technicianId!: string | null;

  @ApiProperty({
    format: 'uuid',
    description: 'The manager or administrator who created the work order.',
  })
  assignedById!: string;

  @ApiProperty({ example: 'Replace the failed bathroom mixer tap' })
  title!: string;

  @ApiProperty({ example: 'Shut off the riser and replace the mixer body.' })
  description!: string;

  @ApiPropertyOptional({
    nullable: true,
    example: 'Isolate the water first and photograph the joint after the test.',
  })
  instructions!: string | null;

  @ApiProperty({ enum: Object.values(MaintenancePriority) })
  priority!: MaintenancePriority;

  @ApiProperty({ enum: Object.values(WorkOrderStatus) })
  status!: WorkOrderStatus;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  scheduledStartDate!: Date | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  deadline!: Date | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  acceptedAt!: Date | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  startedAt!: Date | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  completedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  completionNotes!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Why the job is blocked, while the status is ON_HOLD.',
  })
  holdReason!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Why a facility manager cancelled the work order.',
  })
  cancellationReason!: string | null;

  @ApiProperty({
    example: true,
    description:
      'Derived from the deadline and the current status; never stored. False once the job is completed or cancelled.',
  })
  isOverdue!: boolean;

  @ApiPropertyOptional({ type: WorkOrderUserSummaryDto, nullable: true })
  technician!: WorkOrderUserSummaryDto | null;

  @ApiProperty({ type: WorkOrderUserSummaryDto })
  assignedBy!: WorkOrderUserSummaryDto;

  @ApiProperty({ type: WorkOrderBuildingSummaryDto })
  building!: WorkOrderBuildingSummaryDto;

  @ApiProperty({ type: WorkOrderRequestSummaryDto })
  maintenanceRequest!: WorkOrderRequestSummaryDto;

  @ApiProperty({ type: [WorkOrderImageDto] })
  images!: WorkOrderImageDto[];

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: Date;
}

export class WorkOrderPageMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 3 })
  totalPages!: number;
}

export class WorkOrderPageDto {
  @ApiProperty({ type: [WorkOrderDto] })
  data!: WorkOrderDto[];

  @ApiProperty({ type: WorkOrderPageMetaDto })
  meta!: WorkOrderPageMetaDto;
}

export class TechnicianWorkloadDto {
  @ApiProperty({ format: 'uuid' })
  technicianId!: string;

  @ApiProperty({ example: 'Thabo' })
  firstName!: string;

  @ApiProperty({ example: 'Dlamini' })
  lastName!: string;

  @ApiProperty({ example: 'tech@fixtrack.local' })
  email!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  buildingId!: string | null;

  @ApiProperty({
    example: 3,
    description: 'Work orders that are not COMPLETED or CANCELLED.',
  })
  activeWorkOrders!: number;

  @ApiProperty({ example: 1 })
  overdueWorkOrders!: number;
}
