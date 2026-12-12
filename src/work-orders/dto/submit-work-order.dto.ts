import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

/** The technician's completion evidence. At least one image must come with it. */
export class SubmitWorkOrderDto {
  @ApiProperty({
    example: 'Replaced the mixer body and both seals',
    minLength: 3,
    maxLength: 150,
  })
  @IsString()
  @Length(3, 150)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  title!: string;

  @ApiProperty({
    example:
      'Shut off the riser, replaced the mixer body and both seals, then pressure-tested for 15 minutes.',
    minLength: 10,
    maxLength: 5000,
  })
  @IsString()
  @Length(10, 5000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  description!: string;
}
