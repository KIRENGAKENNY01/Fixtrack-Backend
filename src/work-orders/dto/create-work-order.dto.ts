import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
} from 'class-validator';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';

export class CreateWorkOrderDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'The approved maintenance request this job comes from. It must not be closed and must not already have an active work order.',
  })
  @IsUUID('4')
  maintenanceRequestId!: string;

  @ApiPropertyOptional({
    example: 'Replace the failed bathroom mixer tap',
    minLength: 3,
    maxLength: 150,
    description: 'Defaults to the maintenance request title.',
  })
  @IsOptional()
  @IsString()
  @Length(3, 150)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  title?: string;

  @ApiProperty({
    example:
      'Shut off the riser, replace the mixer body and pressure-test the joint before restoring water.',
    minLength: 10,
    maxLength: 5000,
  })
  @IsString()
  @Length(10, 5000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  description!: string;

  @ApiProperty({
    example:
      'Isolate the water first. Post a notice on the bathroom door. Photograph the joint after the test.',
    minLength: 5,
    maxLength: 5000,
  })
  @IsString()
  @Length(5, 5000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  instructions!: string;

  @ApiPropertyOptional({
    enum: Object.values(MaintenancePriority),
    description: 'Defaults to the priority of the maintenance request.',
  })
  @IsOptional()
  @IsEnum(MaintenancePriority)
  priority?: MaintenancePriority;

  @ApiPropertyOptional({
    format: 'date-time',
    example: '2026-12-01T08:00:00.000Z',
  })
  @IsOptional()
  @IsISO8601()
  scheduledStartDate?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    example: '2026-12-03T17:00:00.000Z',
    description: 'Must be after scheduledStartDate when both are supplied.',
  })
  @IsOptional()
  @IsISO8601()
  deadline?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'An active TECHNICIAN whose home building is the request building. Without it the work order starts PENDING and can be assigned later.',
  })
  @IsOptional()
  @IsUUID('4')
  technicianId?: string;
}
