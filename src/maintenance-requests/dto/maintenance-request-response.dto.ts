import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaintenanceCategory } from '../../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';
import { MaintenanceStatus } from '../../common/enums/maintenance-status.enum.js';
import { UserRole } from '../../common/enums/user-role.enum.js';
import { WorkOrderStatus } from '../../common/enums/work-order-status.enum.js';

/** Documentation shapes only — the service returns Prisma projections. */

export class MaintenanceImageDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    example: '/maintenance-requests/6f1e.../images/2c9a.../content',
    description: 'Authorised API path; never a filesystem path.',
  })
  imageUrl!: string;

  @ApiProperty({ example: 'leak-under-sink.jpg' })
  originalFilename!: string;

  @ApiProperty({ example: 'image/jpeg' })
  mimeType!: string;

  @ApiProperty({ example: 184320 })
  fileSize!: number;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;
}

export class RequestUserSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Amara' })
  firstName!: string;

  @ApiProperty({ example: 'Nkosi' })
  lastName!: string;

  @ApiProperty({ example: 'amara.nkosi@example.com' })
  email!: string;

  @ApiProperty({ enum: Object.values(UserRole), example: UserRole.TECHNICIAN })
  role!: UserRole;
}

export class RequestBuildingSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Maple Tower' })
  name!: string;

  @ApiProperty({ example: 'MPL' })
  code!: string;
}

export class RequestCommentDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ format: 'uuid' })
  authorId!: string;

  @ApiProperty({
    example: 'The photo shows water under the cabinet. Is the supply valve reachable?',
  })
  body!: string;

  @ApiProperty({ type: RequestUserSummaryDto })
  author!: RequestUserSummaryDto;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;
}

export class RequestWorkOrderSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ enum: Object.values(WorkOrderStatus) })
  status!: WorkOrderStatus;
}

export class MaintenanceRequestDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Leaking pipe in the ground-floor bathroom' })
  title!: string;

  @ApiProperty({ example: 'Water is pooling under the sink.' })
  description!: string;

  @ApiProperty({ enum: Object.values(MaintenanceCategory) })
  category!: MaintenanceCategory;

  @ApiProperty({ enum: Object.values(MaintenancePriority) })
  priority!: MaintenancePriority;

  @ApiProperty({ enum: Object.values(MaintenanceStatus) })
  status!: MaintenanceStatus;

  @ApiProperty({ format: 'uuid' })
  createdById!: string;

  @ApiProperty({ format: 'uuid' })
  buildingId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  assignedTechnicianId!: string | null;

  @ApiProperty({ type: RequestUserSummaryDto })
  createdBy!: RequestUserSummaryDto;

  @ApiPropertyOptional({ type: RequestUserSummaryDto, nullable: true })
  assignedTechnician!: RequestUserSummaryDto | null;

  @ApiProperty({ type: RequestBuildingSummaryDto })
  building!: RequestBuildingSummaryDto;

  @ApiProperty({ type: [MaintenanceImageDto] })
  images!: MaintenanceImageDto[];

  @ApiProperty({ type: [RequestWorkOrderSummaryDto] })
  workOrders!: RequestWorkOrderSummaryDto[];

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: Date;
}
