import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '../../common/enums/user-role.enum.js';
import { UserStatus } from '../../common/enums/user-status.enum.js';

export class PublicUserDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Amara' })
  firstName!: string;

  @ApiProperty({ example: 'Nkosi' })
  lastName!: string;

  @ApiProperty({ example: 'amara.nkosi@example.com' })
  email!: string;

  @ApiPropertyOptional({ example: '+27821234567', nullable: true })
  phoneNumber!: string | null;

  @ApiProperty({ enum: Object.values(UserRole), example: UserRole.REQUESTER })
  role!: UserRole;

  @ApiProperty({ enum: Object.values(UserStatus), example: UserStatus.ACTIVE })
  status!: UserStatus;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  buildingId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  profileImage!: string | null;

  @ApiProperty({ example: false })
  emailVerified!: boolean;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  lastLoginAt!: Date | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: Date;
}
