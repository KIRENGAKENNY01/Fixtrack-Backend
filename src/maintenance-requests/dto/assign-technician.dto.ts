import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AssignTechnicianDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'An active TECHNICIAN account. Managers may only assign technicians who work in the request’s building.',
  })
  @IsUUID('4')
  technicianId!: string;
}
