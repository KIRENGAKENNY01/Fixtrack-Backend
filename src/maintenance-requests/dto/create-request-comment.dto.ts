import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

/**
 * A reply on the request thread. There is no edit or delete counterpart: a
 * message is part of the record of what was agreed, so it is append-only.
 */
export class CreateRequestCommentDto {
  @ApiProperty({
    example:
      'The photo shows water under the cabinet. Can you confirm whether the supply valve is reachable?',
    minLength: 1,
    maxLength: 2000,
  })
  @IsString()
  @Length(1, 2000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  body!: string;
}
