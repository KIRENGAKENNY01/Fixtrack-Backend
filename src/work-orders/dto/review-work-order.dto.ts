import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsString, Length } from 'class-validator';
import { WorkOrderReviewDecision } from '../../generated/prisma/enums.js';

export class ReviewWorkOrderDto {
  @ApiProperty({
    enum: Object.values(WorkOrderReviewDecision),
    example: WorkOrderReviewDecision.APPROVED,
  })
  @IsEnum(WorkOrderReviewDecision)
  decision!: WorkOrderReviewDecision;

  @ApiProperty({
    example: 'The repair is complete. The cabinet was left dry and clean.',
    minLength: 10,
    maxLength: 5000,
  })
  @IsString()
  @Length(10, 5000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  notes!: string;
}
