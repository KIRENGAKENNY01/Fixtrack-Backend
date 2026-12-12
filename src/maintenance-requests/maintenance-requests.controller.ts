import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
  ApiNoContentResponse,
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
import { AssignTechnicianDto } from './dto/assign-technician.dto.js';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto.js';
import { CreateRequestCommentDto } from './dto/create-request-comment.dto.js';
import {
  MaintenanceImageDto,
  MaintenanceRequestDto,
  RequestCommentDto,
} from './dto/maintenance-request-response.dto.js';
import { QueryMaintenanceRequestsDto } from './dto/query-maintenance-requests.dto.js';
import { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto.js';
import { UpdateMaintenanceStatusDto } from './dto/update-maintenance-status.dto.js';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  isAllowedImageMimeType,
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_UPLOAD,
  type UploadedImageFile,
} from './maintenance-images.util.js';
import {
  MaintenanceRequestsService,
  type PaginatedMaintenanceRequests,
} from './maintenance-requests.service.js';

const uuidParam = new ParseUUIDPipe({ version: '4' });

@ApiTags('Maintenance Requests')
@ApiBearerAuth()
@Controller('maintenance-requests')
export class MaintenanceRequestsController {
  constructor(
    private readonly maintenanceRequestsService: MaintenanceRequestsService,
  ) {}

  @Post()
  @Roles(UserRole.FACILITY_MANAGER, UserRole.REQUESTER)
  @ApiOperation({
    summary: 'Submit a maintenance request',
    description:
      'Only a requester (reporting their own problem) or a facility manager (filing for their building) may submit. The creator is taken from the access token; the request starts OPEN with priority MEDIUM unless another priority is given. ADMIN cannot report repairs.',
  })
  @ApiCreatedResponse({
    description: 'The created request.',
    type: MaintenanceRequestDto,
  })
  @ApiBadRequestResponse({ description: 'Validation failed or unknown building.' })
  @ApiForbiddenResponse({
    description: 'The role cannot submit requests, or the building is outside the caller’s scope.',
  })
  create(
    @Body() dto: CreateMaintenanceRequestDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestDto> {
    return this.maintenanceRequestsService.create(dto, actor);
  }

  @Get()
  @ApiOperation({
    summary: 'List maintenance requests',
    description:
      'Scoped by role: requesters see what they reported, technicians what is assigned to them, facility managers their building, ADMIN everything. Filterable and paginated.',
  })
  @ApiOkResponse({ description: 'A page of requests plus pagination metadata.' })
  @ApiBadRequestResponse({ description: 'Invalid filter or pagination values.' })
  @ApiForbiddenResponse({ description: 'The building filter is outside the caller’s scope.' })
  findAll(
    @Query() query: QueryMaintenanceRequestsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedMaintenanceRequests> {
    return this.maintenanceRequestsService.findAll(query, actor);
  }

  @Get(':id')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'Get one maintenance request' })
  @ApiOkResponse({
    description: 'The request with its creator, assignee, building and images.',
    type: MaintenanceRequestDto,
  })
  @ApiBadRequestResponse({ description: 'The id is not a UUID.' })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiForbiddenResponse({ description: 'The caller may not access this request.' })
  findOne(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestDto> {
    return this.maintenanceRequestsService.findOne(id, actor);
  }

  @Patch(':id')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Update the details of a request',
    description:
      'Title, description, category and priority only. Status and technician assignment have their own guarded endpoints and are rejected here.',
  })
  @ApiOkResponse({ description: 'The updated request.', type: MaintenanceRequestDto })
  @ApiBadRequestResponse({ description: 'Validation failed or no fields were provided.' })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiForbiddenResponse({ description: 'The caller may not edit this request.' })
  update(
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateMaintenanceRequestDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestDto> {
    return this.maintenanceRequestsService.update(id, dto, actor);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN, UserRole.FACILITY_MANAGER, UserRole.REQUESTER)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'Delete an eligible maintenance request' })
  @ApiNoContentResponse({ description: 'The request was deleted.' })
  @ApiConflictResponse({ description: 'The request has progressed too far to delete.' })
  @ApiForbiddenResponse({ description: 'The caller may not delete this request.' })
  remove(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<void> {
    return this.maintenanceRequestsService.remove(id, actor);
  }

  @Patch(':id/status')
  @Roles(
    UserRole.ADMIN,
    UserRole.FACILITY_MANAGER,
    UserRole.TECHNICIAN,
  )
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Move a request through its lifecycle',
    description:
      'Facility managers and administrators may set any allowed status; a technician may only update a request assigned to them and cannot close it. A request must have a technician assigned before it can move to IN_PROGRESS or ON_HOLD. Transitions outside the lifecycle are rejected with 409.',
  })
  @ApiOkResponse({ description: 'The updated request.', type: MaintenanceRequestDto })
  @ApiConflictResponse({ description: 'The transition is not allowed from the current status.' })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiForbiddenResponse({ description: 'The caller may not change this request status.' })
  updateStatus(
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateMaintenanceStatusDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestDto> {
    return this.maintenanceRequestsService.updateStatus(id, dto, actor);
  }

  @Patch(':id/assignment')
  @Roles(UserRole.ADMIN, UserRole.FACILITY_MANAGER)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Assign a technician',
    description:
      'Only an active TECHNICIAN account can be assigned. A facility manager is limited to the buildings they manage; administrators may assign across buildings.',
  })
  @ApiOkResponse({ description: 'The updated request.', type: MaintenanceRequestDto })
  @ApiBadRequestResponse({ description: 'Not an active technician account for this building.' })
  @ApiConflictResponse({ description: 'The request is closed.' })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiForbiddenResponse({ description: 'The caller may not assign this request.' })
  assignTechnician(
    @Param('id', uuidParam) id: string,
    @Body() dto: AssignTechnicianDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<MaintenanceRequestDto> {
    return this.maintenanceRequestsService.assignTechnician(id, dto, actor);
  }

  @Post(':id/images')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FilesInterceptor('images', MAX_IMAGES_PER_UPLOAD, {
      // The buffer is the only thing the storage provider needs; nothing is
      // written to disk by multer itself.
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
    summary: 'Attach supporting images',
    description:
      'Only for a request the caller can already read. The binary is stored by the storage provider; the database keeps the URL and the metadata.',
  })
  @ApiCreatedResponse({
    description: 'Metadata of the uploaded images.',
    type: [MaintenanceImageDto],
  })
  @ApiBadRequestResponse({ description: 'Unsupported type, oversized file or no file supplied.' })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiForbiddenResponse({ description: 'The caller may not attach images to this request.' })
  addImages(
    @Param('id', uuidParam) id: string,
    @UploadedFiles() files: UploadedImageFile[],
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<MaintenanceImageDto[]> {
    return this.maintenanceRequestsService.addImages(id, files, actor);
  }

  @Post(':id/comments')
  @HttpCode(HttpStatus.CREATED)
  @Roles(
    UserRole.ADMIN,
    UserRole.FACILITY_MANAGER,
    UserRole.TECHNICIAN,
    UserRole.REQUESTER,
  )
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Reply on a maintenance request',
    description:
      'The facility manager uses this to answer the requester after seeing the photos, and the requester can answer back. Everyone who can read the request takes part; a closed request is history and cannot be reopened by a message.',
  })
  @ApiCreatedResponse({
    description: 'The stored reply.',
    type: RequestCommentDto,
  })
  @ApiBadRequestResponse({ description: 'Validation failed.' })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiForbiddenResponse({ description: 'The caller may not reply on this request.' })
  addComment(
    @Param('id', uuidParam) id: string,
    @Body() dto: CreateRequestCommentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<RequestCommentDto> {
    return this.maintenanceRequestsService.addComment(id, dto, actor);
  }

  @Get(':id/comments')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'List the replies on a request',
    description:
      'Oldest first. Authorised with the same rules as the request itself, so the thread cannot be read by someone who cannot read the request.',
  })
  @ApiOkResponse({ description: 'The replies.', type: [RequestCommentDto] })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiForbiddenResponse({ description: 'The caller may not access this request.' })
  listComments(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<RequestCommentDto[]> {
    return this.maintenanceRequestsService.listComments(id, actor);
  }

  @Get(':id/images')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'List the images of a request' })
  @ApiOkResponse({ description: 'Image metadata, oldest first.', type: [MaintenanceImageDto] })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiForbiddenResponse({ description: 'The caller may not access this request.' })
  listImages(
    @Param('id', uuidParam) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<MaintenanceImageDto[]> {
    return this.maintenanceRequestsService.listImages(id, actor);
  }

  @Get(':id/images/:imageId/content')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'imageId', format: 'uuid' })
  @ApiOperation({
    summary: 'Download the binary of an attached image',
    description:
      'Authorised with the same rules as the request itself, so an image URL cannot be used to bypass ownership.',
  })
  @ApiOkResponse({ description: 'The image bytes.' })
  @ApiNotFoundResponse({ description: 'No such request or image.' })
  @ApiForbiddenResponse({ description: 'The caller may not access this request.' })
  async downloadImage(
    @Param('id', uuidParam) id: string,
    @Param('imageId', uuidParam) imageId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.maintenanceRequestsService.openImage(id, imageId, actor);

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
}
