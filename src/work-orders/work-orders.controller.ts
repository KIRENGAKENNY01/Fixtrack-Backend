import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { UserRole } from '../common/enums/user-role.enum.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  isAllowedImageMimeType,
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_UPLOAD,
  type UploadedImageFile,
} from '../common/storage/image-upload.util.js';
import { AssignWorkOrderTechnicianDto } from './dto/assign-work-order-technician.dto.js';
import { CancelWorkOrderDto } from './dto/cancel-work-order.dto.js';
import { CreateWorkOrderDto } from './dto/create-work-order.dto.js';
import { HoldWorkOrderDto } from './dto/hold-work-order.dto.js';
import { RequestHoldWorkOrderDto, DecideHoldRequestDto } from './dto/request-hold-work-order.dto.js';
import { ReviewWorkOrderDto } from './dto/review-work-order.dto.js';
import { SubmitWorkOrderDto } from './dto/submit-work-order.dto.js';
import { QueryWorkOrdersDto } from './dto/query-work-orders.dto.js';
import { UpdateWorkOrderDto } from './dto/update-work-order.dto.js';
import { UpdateWorkOrderStatusDto } from './dto/update-work-order-status.dto.js';
import {
  TechnicianWorkloadDto,
  WorkOrderDto,
  WorkOrderImageDto,
  WorkOrderPageDto,
} from './dto/work-order-response.dto.js';
import {
  WorkOrdersService,
  type PaginatedWorkOrders,
  type TechnicianWorkloadEntry,
} from './work-orders.service.js';

const uuidParam = new ParseUUIDPipe({ version: '4' });

const ALL_ROLES = [
  UserRole.ADMIN,
  UserRole.FACILITY_MANAGER,
  UserRole.TECHNICIAN,
  UserRole.REQUESTER,
] as const;

const MANAGING_ROLES = [
  UserRole.ADMIN,
  UserRole.FACILITY_MANAGER,
] as const;

@ApiTags('Work Orders')
@ApiBearerAuth()
@Controller('work-orders')
export class WorkOrdersController {
  constructor(private readonly workOrdersService: WorkOrdersService) {}

  @Post()
  @Roles(...MANAGING_ROLES)
  @ApiOperation({
    summary: 'Create a work order from a maintenance request',
    description:
      'The creator is taken from the access token. The building, title and priority default to the maintenance request. With a technicianId the work order starts ASSIGNED, otherwise PENDING. A request can only have one active work order at a time.',
  })
  @ApiCreatedResponse({ description: 'The created work order.', type: WorkOrderDto })
  @ApiBadRequestResponse({
    description: 'Validation failed, invalid deadline order, or an ineligible technician.',
  })
  @ApiConflictResponse({
    description: 'The request is closed or already has an active work order.',
  })
  @ApiNotFoundResponse({ description: 'No such maintenance request.' })
  @ApiForbiddenResponse({ description: 'The role or building is outside the caller’s scope.' })
  create(
    @Body() dto: CreateWorkOrderDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.create(dto, actor);
  }

  @Get()
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'List work orders',
    description:
      'Scoped by role: facility managers see their buildings, technicians only the jobs assigned to them, requesters the work for requests they filed, and administrators everything. Supports pagination, filtering, deadline buckets and sorting; each row carries a derived isOverdue flag.',
  })
  @ApiOkResponse({ description: 'A page of work orders plus pagination metadata.', type: WorkOrderPageDto })
  @ApiBadRequestResponse({ description: 'Invalid filter or pagination values.' })
  @ApiForbiddenResponse({ description: 'The building filter is outside the caller’s scope.' })
  findAll(
    @Query() query: QueryWorkOrdersDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedWorkOrders> {
    return this.workOrdersService.findAll(query, actor);
  }

  @Get('overdue')
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'List overdue work orders',
    description:
      'A work order is overdue when its deadline has passed and its status is neither COMPLETED nor CANCELLED. The flag is calculated from the deadline at read time; it is never stored. Soonest deadline first.',
  })
  @ApiOkResponse({ description: 'A page of overdue work orders.', type: WorkOrderPageDto })
  @ApiForbiddenResponse({ description: 'The caller has no work order scope.' })
  findOverdue(
    @Query() query: QueryWorkOrdersDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedWorkOrders> {
    return this.workOrdersService.findOverdue(query, actor);
  }

  @Get('technician/my-work-orders')
  @Roles(UserRole.TECHNICIAN)
  @ApiOperation({
    summary: 'List your own assigned work orders',
    description:
      'The technician dashboard. The technician comes from the token, so no id can be supplied to read someone else’s queue.',
  })
  @ApiOkResponse({ description: 'A page of the technician’s work orders.', type: WorkOrderPageDto })
  @ApiForbiddenResponse({ description: 'The caller is not a technician.' })
  findMyWorkOrders(
    @Query() query: QueryWorkOrdersDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedWorkOrders> {
    return this.workOrdersService.findMyWorkOrders(query, actor);
  }

  @Get('technicians')
  @Roles(...MANAGING_ROLES)
  @ApiOperation({
    summary: 'List technicians and their workload',
    description:
      'Only active technicians of the buildings the caller manages (an administrator sees every building). Counts are derived: active work orders exclude COMPLETED and CANCELLED, and overdue ones have a passed deadline.',
  })
  @ApiOkResponse({
    description: 'One row per technician.',
    type: [TechnicianWorkloadDto],
  })
  @ApiForbiddenResponse({ description: 'The role or building is outside the caller’s scope.' })
  technicianWorkload(
    @Query() query: QueryWorkOrdersDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<TechnicianWorkloadEntry[]> {
    return this.workOrdersService.technicianWorkload(query, actor);
  }

  @Post(':id/images')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FilesInterceptor('images', MAX_IMAGES_PER_UPLOAD, {
      storage: memoryStorage(),
      limits: { fileSize: MAX_IMAGE_BYTES, files: MAX_IMAGES_PER_UPLOAD },
      fileFilter: (_request, file, callback) => {
        if (!isAllowedImageMimeType(file.mimetype)) {
          callback(
            new BadRequestException(
              `Unsupported image type: ${file.mimetype}. Allowed: ${ALLOWED_IMAGE_MIME_TYPES.join(', ')}`,
            ),
            false,
          );
          return;
        }

        callback(null, true);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['images'],
      properties: {
        images: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
          description: `Up to ${MAX_IMAGES_PER_UPLOAD} JPEG, PNG or WebP files of at most ${MAX_IMAGE_BYTES / (1024 * 1024)} MB each.`,
        },
      },
    },
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Attach evidence photos to a work order',
    description:
      'The assigned technician, the manager of the building and an administrator may upload. Photos may also be added after completion, as proof of the finished repair; a cancelled work order accepts none.',
  })
  @ApiCreatedResponse({
    description: 'Metadata of the uploaded images.',
    type: [WorkOrderImageDto],
  })
  @ApiBadRequestResponse({
    description: 'Unsupported type, oversized file or no file supplied.',
  })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not attach images here.' })
  addImages(
    @Param('id', uuidParam) id: string,
    @UploadedFiles() files: UploadedImageFile[],
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderImageDto[]> {
    return this.workOrdersService.addImages(id, files, actor);
  }

  @Get(':id/images')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'List the evidence photos of a work order' })
  @ApiOkResponse({ description: 'Image metadata, oldest first.', type: [WorkOrderImageDto] })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not access this work order.' })
  listImages(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderImageDto[]> {
    return this.workOrdersService.listImages(id, actor);
  }

  @Get(':id/images/:imageId/content')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'imageId', format: 'uuid' })
  @ApiOperation({
    summary: 'Download the binary of a work order image',
    description:
      'Authorised with the same rules as the work order, so the URL cannot be used to bypass ownership.',
  })
  @ApiOkResponse({ description: 'The image bytes.' })
  @ApiNotFoundResponse({ description: 'No such work order or image.' })
  @ApiForbiddenResponse({ description: 'The caller may not access this work order.' })
  async downloadImage(
    @Param('id', uuidParam) id: string,
    @Param('imageId', uuidParam) imageId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.workOrdersService.openImage(id, imageId, actor);

    response.set({
      'Content-Type': file.mimeType,
      'Content-Length': String(file.size),
      'Content-Disposition': `inline; filename="${file.filename.replace(/["\\]/g, '')}"`,
      // User-supplied bytes are served from the API origin; nosniff stops a
      // browser from reinterpreting a polyglot file as HTML or JavaScript.
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=60',
    });

    return new StreamableFile(file.stream);
  }

  @Get(':id')
  @Roles(...ALL_ROLES)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'Get one work order' })
  @ApiOkResponse({
    description: 'The work order with its technician, creator, building and request.',
    type: WorkOrderDto,
  })
  @ApiBadRequestResponse({ description: 'The id is not a UUID.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not access this work order.' })
  findOne(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.findOne(id, actor);
  }

  @Patch(':id')
  @Roles(...MANAGING_ROLES)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Update the details of a work order',
    description:
      'Title, description, instructions, priority and dates only. Status, assignment and cancellation have their own routes and are rejected here.',
  })
  @ApiOkResponse({ description: 'The updated work order.', type: WorkOrderDto })
  @ApiBadRequestResponse({ description: 'Validation failed or no fields were provided.' })
  @ApiConflictResponse({ description: 'The work order is completed or cancelled.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not edit this work order.' })
  update(
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateWorkOrderDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.update(id, dto, actor);
  }

  @Patch(':id/assign')
  @Roles(...MANAGING_ROLES)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Assign a technician to a pending work order',
    description:
      'The technician must be an active TECHNICIAN account of the work order’s building. Assigning the same technician again changes nothing.',
  })
  @ApiOkResponse({ description: 'The assigned work order.', type: WorkOrderDto })
  @ApiBadRequestResponse({ description: 'Not an active technician of this building.' })
  @ApiConflictResponse({ description: 'The lifecycle does not allow assigning at this status.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not assign this work order.' })
  assign(
    @Param('id', uuidParam) id: string,
    @Body() dto: AssignWorkOrderTechnicianDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.assign(id, dto, actor);
  }

  @Patch(':id/reassign')
  @Roles(...MANAGING_ROLES)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Reassign a work order to another technician',
    description:
      'The lifecycle restarts at ASSIGNED and the acceptance and start timestamps are cleared, because the new technician has not worked on it yet. The previous technician is dropped.',
  })
  @ApiOkResponse({ description: 'The reassigned work order.', type: WorkOrderDto })
  @ApiBadRequestResponse({ description: 'Not an active technician of this building.' })
  @ApiConflictResponse({ description: 'There is no technician to reassign, or the job is finished.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not reassign this work order.' })
  reassign(
    @Param('id', uuidParam) id: string,
    @Body() dto: AssignWorkOrderTechnicianDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.reassign(id, dto, actor);
  }

  @Patch(':id/status')
  @Roles(
    UserRole.ADMIN,
    UserRole.FACILITY_MANAGER,
    UserRole.TECHNICIAN,
  )
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Move a work order through its lifecycle',
    description:
      'ASSIGNED → IN_PROGRESS accepts a job (only the assigned technician may do it). ON_HOLD is set through the hold route, which needs notes. WAITING_FOR_REVIEW, COMPLETED and CANCELLED are refused here: they have their own routes.',
  })
  @ApiOkResponse({ description: 'The updated work order.', type: WorkOrderDto })
  @ApiBadRequestResponse({ description: 'A hold without a reason.' })
  @ApiConflictResponse({ description: 'The transition is not allowed from the current status.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not change this work order.' })
  updateStatus(
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateWorkOrderStatusDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.updateStatus(id, dto, actor);
  }

  @Patch(':id/hold')
  @Roles(UserRole.ADMIN, UserRole.FACILITY_MANAGER)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Put a work order on hold',
    description:
      'The facility manager responsible for the building pauses the job with mandatory notes. The notes, the person and the time are stored, and the technician is notified. Resuming restores the status the job had before the hold.',
  })
  @ApiOkResponse({ description: 'The work order on hold.', type: WorkOrderDto })
  @ApiBadRequestResponse({ description: 'Missing or too short hold notes.' })
  @ApiConflictResponse({ description: 'The work order is finished.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not pause this work order.' })
  hold(
    @Param('id', uuidParam) id: string,
    @Body() dto: HoldWorkOrderDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.hold(id, dto, actor);
  }

  @Patch(':id/resume')
  @Roles(UserRole.ADMIN, UserRole.FACILITY_MANAGER)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Resume a work order that is on hold',
    description:
      'Returns the work order to the status it had before the hold, where possible.',
  })
  @ApiOkResponse({ description: 'The resumed work order.', type: WorkOrderDto })
  @ApiConflictResponse({ description: 'The work order is not on hold.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not resume this work order.' })
  resume(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.resume(id, actor);
  }

  @Post(':id/hold-requests')
  @HttpCode(HttpStatus.CREATED)
  @Roles(UserRole.ADMIN, UserRole.FACILITY_MANAGER, UserRole.TECHNICIAN)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'Request that a work order be put on hold' })
  @ApiCreatedResponse({ description: 'The pending hold request.' })
  requestHold(
    @Param('id', uuidParam) id: string,
    @Body() dto: RequestHoldWorkOrderDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.workOrdersService.requestHold(id, dto.reason, actor);
  }

  @Get(':id/hold-requests')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'List hold requests for a work order' })
  @ApiOkResponse({ description: 'The hold requests.' })
  listHoldRequests(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.workOrdersService.listHoldRequests(id, actor);
  }

  @Patch(':id/hold-requests/:requestId/approve')
  @Roles(...MANAGING_ROLES)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'requestId', format: 'uuid' })
  @ApiOperation({ summary: 'Approve a pending hold request' })
  @ApiOkResponse({ description: 'The work order on hold.', type: WorkOrderDto })
  approveHoldRequest(
    @Param('id', uuidParam) id: string,
    @Param('requestId', uuidParam) requestId: string,
    @Body() dto: DecideHoldRequestDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.workOrdersService.approveHoldRequest(id, requestId, dto.notes, actor);
  }

  @Patch(':id/hold-requests/:requestId/reject')
  @Roles(...MANAGING_ROLES)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'requestId', format: 'uuid' })
  @ApiOperation({ summary: 'Reject a pending hold request' })
  @ApiOkResponse({ description: 'The rejected hold request.' })
  rejectHoldRequest(
    @Param('id', uuidParam) id: string,
    @Param('requestId', uuidParam) requestId: string,
    @Body() dto: DecideHoldRequestDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.workOrdersService.rejectHoldRequest(id, requestId, dto.notes ?? '', actor);
  }

  @Post(':id/submissions')
  @HttpCode(HttpStatus.CREATED)
  @Roles(UserRole.TECHNICIAN)
  @UseInterceptors(
    FilesInterceptor('images', MAX_IMAGES_PER_UPLOAD, {
      storage: memoryStorage(),
      limits: { fileSize: MAX_IMAGE_BYTES, files: MAX_IMAGES_PER_UPLOAD },
      fileFilter: (_request, file, callback) => {
        if (!isAllowedImageMimeType(file.mimetype)) {
          callback(
            new BadRequestException(
              `Unsupported image type: ${file.mimetype}. Allowed: ${ALLOWED_IMAGE_MIME_TYPES.join(', ')}`,
            ),
            false,
          );
          return;
        }

        callback(null, true);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['title', 'description', 'images'],
      properties: {
        title: { type: 'string', maxLength: 150 },
        description: { type: 'string', maxLength: 5000 },
        images: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
          description: `One to ${MAX_IMAGES_PER_UPLOAD} JPEG, PNG or WebP files of at most ${MAX_IMAGE_BYTES / (1024 * 1024)} MB each.`,
        },
      },
    },
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Submit completed work for review',
    description:
      'Only the technician assigned to an IN_PROGRESS work order may submit. The title and description are mandatory, and at least one image is required. The status becomes WAITING_FOR_REVIEW and the facility manager is notified. Every submission is kept as history.',
  })
  @ApiCreatedResponse({ description: 'The work order awaiting review.', type: WorkOrderDto })
  @ApiBadRequestResponse({ description: 'Validation failed or no image was supplied.' })
  @ApiConflictResponse({ description: 'The work order is not in progress.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller is not the assigned technician.' })
  submit(
    @Param('id', uuidParam) id: string,
    @Body() dto: SubmitWorkOrderDto,
    @UploadedFiles() files: UploadedImageFile[],
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.submit(id, dto, files, actor);
  }

  @Get(':id/submissions')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'List the completion submissions of a work order',
    description: 'Oldest first, each with its evidence images and review decisions.',
  })
  @ApiOkResponse({ description: 'The submissions.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not access this work order.' })
  listSubmissions(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.workOrdersService.listSubmissions(id, actor);
  }

  @Get(':id/submissions/:submissionId/images/:imageId/content')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'submissionId', format: 'uuid' })
  @ApiParam({ name: 'imageId', format: 'uuid' })
  @ApiOperation({ summary: 'Download one evidence image of a submission' })
  @ApiOkResponse({ description: 'The image bytes.' })
  @ApiNotFoundResponse({ description: 'No such work order, submission or image.' })
  @ApiForbiddenResponse({ description: 'The caller may not access this work order.' })
  async downloadSubmissionImage(
    @Param('id', uuidParam) id: string,
    @Param('submissionId', uuidParam) submissionId: string,
    @Param('imageId', uuidParam) imageId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.workOrdersService.openSubmissionImage(
      id,
      submissionId,
      imageId,
      actor,
    );

    response.set({
      'Content-Type': file.mimeType,
      'Content-Length': String(file.size),
      'Content-Disposition': `inline; filename="${file.filename.replace(/["\\]/g, '')}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=60',
    });

    return new StreamableFile(file.stream);
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.CREATED)
  @Roles(UserRole.ADMIN, UserRole.FACILITY_MANAGER)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Review the submitted work',
    description:
      'The facility manager approves the completion, which sets COMPLETED and stores the notes, or requests improvements, which returns the job to IN_PROGRESS and notifies the technician with the comments.',
  })
  @ApiCreatedResponse({ description: 'The reviewed work order.', type: WorkOrderDto })
  @ApiBadRequestResponse({ description: 'Missing or too short review notes.' })
  @ApiConflictResponse({ description: 'The work order is not waiting for review.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not review this work order.' })
  review(
    @Param('id', uuidParam) id: string,
    @Body() dto: ReviewWorkOrderDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.review(id, dto, actor);
  }

  @Patch(':id/cancel')
  @Roles(...MANAGING_ROLES)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Cancel a work order with a reason',
    description:
      'Allowed from any non-terminal status. The reason is stored and the work order becomes CANCELLED, which is final.',
  })
  @ApiOkResponse({ description: 'The cancelled work order.', type: WorkOrderDto })
  @ApiBadRequestResponse({ description: 'Missing or too short cancellation reason.' })
  @ApiConflictResponse({ description: 'The work order is already completed or cancelled.' })
  @ApiNotFoundResponse({ description: 'No such work order.' })
  @ApiForbiddenResponse({ description: 'The caller may not cancel this work order.' })
  cancel(
    @Param('id', uuidParam) id: string,
    @Body() dto: CancelWorkOrderDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<WorkOrderDto> {
    return this.workOrdersService.cancel(id, dto, actor);
  }
}
