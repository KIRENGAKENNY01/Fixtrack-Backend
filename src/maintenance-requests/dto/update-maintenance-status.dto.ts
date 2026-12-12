import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { MaintenanceStatus } from '../../common/enums/maintenance-status.enum.js';

/**
 * Status is a separate, guarded operation: it cannot be smuggled into a PATCH
 * of the request details, and it is validated against the transition table.
 */
export class UpdateMaintenanceStatusDto {
  @ApiProperty({
    enum: Object.values(MaintenanceStatus),
    example: MaintenanceStatus.IN_PROGRESS,
  })
  @IsEnum(MaintenanceStatus)
  status!: MaintenanceStatus;
}
