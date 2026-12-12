import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ActivityAction } from '../../common/enums/activity-action.enum.js';
import { ActivityEntityType } from '../../common/enums/activity-entity-type.enum.js';
import { UserRole } from '../../common/enums/user-role.enum.js';

/**
 * The actor as they were when the action happened. The snapshot survives the
 * deletion of the account, which is why it is returned alongside the id.
 */
export class ActivityLogActorDto {
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  id!: string | null;

  @ApiProperty({ nullable: true, type: String })
  email!: string | null;

  @ApiProperty({ nullable: true, type: String })
  name!: string | null;

  @ApiPropertyOptional({ enum: Object.values(UserRole), nullable: true })
  role!: UserRole | null;
}

export class ActivityLogDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: Object.values(ActivityAction) })
  action!: ActivityAction;

  @ApiProperty({ enum: Object.values(ActivityEntityType) })
  entityType!: ActivityEntityType;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  entityId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  buildingId!: string | null;

  @ApiProperty()
  description!: string;

  @ApiProperty({ type: ActivityLogActorDto })
  actor!: ActivityLogActorDto;

  @ApiPropertyOptional({
    type: Object,
    nullable: true,
    description: 'Only the fields that changed, with their previous values.',
  })
  previousValues!: Record<string, unknown> | null;

  @ApiPropertyOptional({
    type: Object,
    nullable: true,
    description: 'Only the fields that changed, with their new values.',
  })
  newValues!: Record<string, unknown> | null;

  @ApiPropertyOptional({
    type: Object,
    nullable: true,
    description: 'Context such as a hold reason or the names of changed fields.',
  })
  metadata!: Record<string, unknown> | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  ipAddress!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  userAgent!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;
}

export class ActivityLogPageMetaDto {
  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  total!: number;

  @ApiProperty()
  totalPages!: number;
}

export class ActivityLogPageDto {
  @ApiProperty({ type: [ActivityLogDto] })
  data!: ActivityLogDto[];

  @ApiProperty({ type: ActivityLogPageMetaDto })
  meta!: ActivityLogPageMetaDto;
}
