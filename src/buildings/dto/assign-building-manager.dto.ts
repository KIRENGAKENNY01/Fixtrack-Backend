import { ApiProperty } from '@nestjs/swagger';
import { IsDefined, IsUUID, ValidateIf } from 'class-validator';

export class AssignBuildingManagerDto {
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    description:
      'FACILITY_MANAGER account to put in charge of the building, or null to remove the current manager.',
  })
  @IsDefined()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('4')
  managerId!: string | null;
}
