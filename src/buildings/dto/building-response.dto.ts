import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BuildingManagerDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Maya' })
  firstName!: string;

  @ApiProperty({ example: 'Mokoena' })
  lastName!: string;

  @ApiProperty({ example: 'manager@fixtrack.local' })
  email!: string;
}

export class BuildingDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Maple Tower' })
  name!: string;

  @ApiProperty({ example: 'MPL' })
  code!: string;

  @ApiPropertyOptional({ example: '12 Maple Street', nullable: true })
  address!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  managerId!: string | null;

  @ApiPropertyOptional({ type: BuildingManagerDto, nullable: true })
  manager!: BuildingManagerDto | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: Date;
}
