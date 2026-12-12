import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { WorkOrderStatus } from '../../common/enums/work-order-status.enum.js';

/**
 * The states reachable through the generic status route. WAITING_FOR_REVIEW is
 * only settable by submitting completion evidence, COMPLETED only by a manager
 * approving that submission, and CANCELLED only through the cancel route.
 */
export const STATUS_TRANSITION_STATUSES = [
  WorkOrderStatus.IN_PROGRESS,
  WorkOrderStatus.ON_HOLD,
] as const;

export class UpdateWorkOrderStatusDto {
  @ApiProperty({
    enum: STATUS_TRANSITION_STATUSES,
    example: WorkOrderStatus.IN_PROGRESS,
  })
  @IsIn(STATUS_TRANSITION_STATUSES)
  status!: (typeof STATUS_TRANSITION_STATUSES)[number];

  @ApiPropertyOptional({
    description: 'Required when the new status is ON_HOLD.',
    example: 'Waiting for the replacement part to be delivered.',
  })
  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  reason?: string;
}
