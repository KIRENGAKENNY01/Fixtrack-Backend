import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { RegisterDto } from '../../auth/dto/register.dto.js';
import { UserRole } from '../../common/enums/user-role.enum.js';
import { UserStatus } from '../../common/enums/user-status.enum.js';

/**
 * Administrators may set the role and initial status; public registration
 * never sees these fields because `forbidNonWhitelisted` rejects them there.
 */
export class CreateUserDto extends RegisterDto {
  @ApiPropertyOptional({
    enum: Object.values(UserRole),
    default: UserRole.REQUESTER,
  })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiPropertyOptional({
    enum: Object.values(UserStatus),
    default: UserStatus.ACTIVE,
  })
  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'Building the account belongs to. Required for a REQUESTER to submit requests and for a FACILITY_MANAGER to manage one. Administrators may choose any building; a facility manager may only add accounts to the building they manage.',
  })
  @IsOptional()
  @IsUUID('4')
  buildingId?: string | null;
}
