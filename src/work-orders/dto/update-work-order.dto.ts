import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';
import { MaintenancePriority } from '../../common/enums/maintenance-priority.enum.js';

/**
 * Descriptive fields only. Status, assignment and cancellation have their own
 * guarded routes and are rejected here (the global ValidationPipe forbids
 * unknown properties).
 */
export class UpdateWorkOrderDto {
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

  @ApiPropertyOptional({ minLength: 5, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @Length(5, 5000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  instructions?: string;

  @ApiPropertyOptional({ enum: Object.values(MaintenancePriority) })
  @IsOptional()
  @IsEnum(MaintenancePriority)
  priority?: MaintenancePriority;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  scheduledStartDate?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Must be after the effective scheduled start date.',
  })
  @IsOptional()
  @IsISO8601()
  deadline?: string;
}
