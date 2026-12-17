import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/;

export class ResetPasswordDto {
  @ApiProperty({ description: 'Single-use token from the reset email.' })
  @IsString()
  @Matches(/^[a-f0-9]{64}$/i)
  token!: string;

  @ApiProperty({
    example: 'Str0ng!Passw0rd',
    minLength: 8,
    maxLength: 72,
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(PASSWORD_PATTERN, {
    message:
      'password must contain an uppercase letter, a lowercase letter, a number and a special character',
  })
  password!: string;
}
