import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { MaintenanceCategory } from '../../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';

export class CreateMaintenanceRequestDto {
  @ApiProperty({
    example: 'Leaking pipe in the ground-floor bathroom',
    minLength: 3,
    maxLength: 150,
  })
  @IsString()
  @Length(3, 150)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  title!: string;

  @ApiProperty({
    example:
      'Water is pooling under the sink and the cabinet is starting to swell.',
    minLength: 10,
    maxLength: 5000,
  })
  @IsString()
  @Length(10, 5000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  description!: string;

  @ApiProperty({
    enum: Object.values(MaintenanceCategory),
    example: MaintenanceCategory.PLUMBING,
  })
  @IsEnum(MaintenanceCategory)
  category!: MaintenanceCategory;

  @ApiPropertyOptional({
    enum: Object.values(MaintenancePriority),
    default: MaintenancePriority.MEDIUM,
  })
  @IsOptional()
  @IsEnum(MaintenancePriority)
  priority?: MaintenancePriority;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Target building, used only by a FACILITY_MANAGER. A requester always reports for the building linked to their own account and this field is ignored.',
  })
  @IsOptional()
  @IsUUID('4')
  buildingId?: string;
}
