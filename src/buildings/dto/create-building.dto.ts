import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsString,
  IsUUID,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator';

const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]*$/;

export class CreateBuildingDto {
  @ApiProperty({ example: 'Maple Tower' })
  @IsString()
  @Length(1, 150)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name!: string;

  @ApiProperty({
    example: 'MPL',
    description: 'Short unique code, stored in upper case.',
  })
  @IsString()
  @Length(2, 20)
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(CODE_PATTERN, {
    message: 'code may only contain letters, numbers, hyphens and underscores',
  })
  code!: string;

  @ApiPropertyOptional({ example: '12 Maple Street', nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @Length(1, 255)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  address?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'FACILITY_MANAGER account responsible for the building. Only an ADMIN may set it.',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsUUID('4')
  managerId?: string | null;
}
