import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { UserRole } from '../../common/enums/user-role.enum.js';

const PHONE_PATTERN = /^\+?[1-9]\d{6,14}$/;

export class UpdateUserDto {
  @ApiPropertyOptional({ example: 'Amara' })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  firstName?: string;

  @ApiPropertyOptional({ example: 'Nkosi' })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  lastName?: string;

  @ApiPropertyOptional({ example: 'amara.nkosi@example.com' })
  @IsOptional()
  @IsEmail({}, { message: 'email must be a valid email address' })
  @MaxLength(255)
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  email?: string;

  @ApiPropertyOptional({ example: '+27821234567', nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @Matches(PHONE_PATTERN, {
    message: 'phoneNumber must be a valid international phone number',
  })
  phoneNumber?: string | null;

  @ApiPropertyOptional({
    example: 'https://cdn.example.com/avatars/amara.png',
    nullable: true,
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  profileImage?: string | null;

  @ApiPropertyOptional({
    enum: Object.values(UserRole),
    description: 'Only administrators may change roles; nobody may change their own.',
  })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'Building membership is administrative, never self-service: send null to unlink the account. Administrators may assign any building; a facility manager may only assign a building they manage.',
  })
  @IsOptional()
  @IsUUID('4')
  buildingId?: string | null;
}
