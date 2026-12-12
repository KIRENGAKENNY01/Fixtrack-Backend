import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/;
const PHONE_PATTERN = /^\+?[1-9]\d{6,14}$/;

export class RegisterDto {
  @ApiProperty({ example: 'Amara' })
  @IsString()
  @Length(1, 100)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  firstName!: string;

  @ApiProperty({ example: 'Nkosi' })
  @IsString()
  @Length(1, 100)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  lastName!: string;

  @ApiProperty({ example: 'amara.nkosi@example.com' })
  @IsEmail({}, { message: 'email must be a valid email address' })
  @MaxLength(255)
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  email!: string;

  @ApiProperty({
    example: 'Str0ng!Passw0rd',
    minLength: 8,
    maxLength: 72,
    description:
      'At least 8 characters with an uppercase letter, a lowercase letter, a number and a special character.',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(PASSWORD_PATTERN, {
    message:
      'password must contain an uppercase letter, a lowercase letter, a number and a special character',
  })
  password!: string;

  @ApiPropertyOptional({
    example: 'Maple Tower',
    nullable: true,
    description:
      'Name of the building the account belongs to, as returned by GET /auth/buildings. Omit it when the facility manager has not placed the account in a building yet.',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @Length(1, 150)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  buildingName?: string | null;

  @ApiPropertyOptional({ example: '+27821234567', nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @Matches(PHONE_PATTERN, {
    message: 'phoneNumber must be a valid international phone number',
  })
  phoneNumber?: string | null;
}
