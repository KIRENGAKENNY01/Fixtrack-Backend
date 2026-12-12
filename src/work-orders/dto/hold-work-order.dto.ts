import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

export class HoldWorkOrderDto {
  @ApiProperty({
    example: 'The replacement part is on back order until next week.',
    minLength: 5,
    maxLength: 1000,
  })
  @IsString()
  @Length(5, 1000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  notes!: string;
}
