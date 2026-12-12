import { ApiProperty } from '@nestjs/swagger';

/**
 * The minimum a sign-up form needs to offer a building choice. Addresses and
 * members are deliberately absent: the endpoint powering it is public.
 */
export class SignupBuildingDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Maple Tower' })
  name!: string;

  @ApiProperty({ example: 'MPL' })
  code!: string;
}
