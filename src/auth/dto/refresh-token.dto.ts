import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class RefreshTokenDto {
  @ApiProperty({
    description: 'The refresh token returned by login or refresh.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  refreshToken!: string;
}
