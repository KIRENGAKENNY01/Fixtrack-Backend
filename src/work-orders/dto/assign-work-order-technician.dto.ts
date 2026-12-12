import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AssignWorkOrderTechnicianDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'An active TECHNICIAN account whose home building is the work order building.',
  })
  @IsUUID('4')
  technicianId!: string;
}
