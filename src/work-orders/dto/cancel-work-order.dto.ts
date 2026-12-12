import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

export class CancelWorkOrderDto {
  @ApiProperty({
    example: 'The requester withdrew the report; the building will be renovated instead.',
    minLength: 5,
    maxLength: 1000,
  })
  @IsString()
  @Length(5, 1000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  reason!: string;
}
