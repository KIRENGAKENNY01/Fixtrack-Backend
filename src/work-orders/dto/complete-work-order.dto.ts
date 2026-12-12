import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

export class CompleteWorkOrderDto {
  @ApiProperty({
    example:
      'Replaced the mixer body and both seals. Pressure-tested for 15 minutes with no leaks; the cabinet was dried and left open to air.',
    minLength: 10,
    maxLength: 5000,
  })
  @IsString()
  @Length(10, 5000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  completionNotes!: string;
}
