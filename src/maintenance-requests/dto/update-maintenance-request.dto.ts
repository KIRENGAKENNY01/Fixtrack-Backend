import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, Length } from 'class-validator';
import { MaintenanceCategory } from '../../common/enums/maintenance-category.enum.js';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';

/**
 * Descriptive fields only. `status` and `assignedTechnicianId` are absent on
 * purpose: they have guarded endpoints, and the global ValidationPipe rejects
 * them here with 400 (`forbidNonWhitelisted`).
 */
export class UpdateMaintenanceRequestDto {
  @ApiPropertyOptional({ minLength: 3, maxLength: 150 })
  @IsOptional()
  @IsString()
  @Length(3, 150)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  title?: string;

  @ApiPropertyOptional({ minLength: 10, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @Length(10, 5000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  description?: string;

  @ApiPropertyOptional({ enum: Object.values(MaintenanceCategory) })
  @IsOptional()
  @IsEnum(MaintenanceCategory)
  category?: MaintenanceCategory;

  @ApiPropertyOptional({ enum: Object.values(MaintenancePriority) })
  @IsOptional()
  @IsEnum(MaintenancePriority)
  priority?: MaintenancePriority;
}
