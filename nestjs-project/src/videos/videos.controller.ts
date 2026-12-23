import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Redirect,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import {
  CompleteUploadResponseDto,
  InitiateUploadResponseDto,
  UploadStatusResponseDto,
} from './dto/upload-response.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import { VideoSlugParamDto } from './dto/video-slug-param.dto';
import { VideosService } from './videos.service';

const ERROR_SCHEMA = { $ref: getSchemaPath(ApiErrorEnvelope) };
const REDIRECT_HEADERS = {
  Location: {
    description: 'Short-lived presigned URL of the video file in the storage',
    schema: { type: 'string', format: 'uri' },
  },
};

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      "Pre-registers the video as a draft in the caller's channel and opens a multipart upload. Returns one presigned URL per part: PUT each part straight to the storage, then call POST /videos/{id}/upload/complete.",
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created and upload started',
    type: InitiateUploadResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 413,
    description: 'VIDEO_TOO_LARGE — fileSize exceeds the maximum upload size',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 415,
    description: 'UNSUPPORTED_VIDEO_TYPE — contentType is not allowed',
    schema: ERROR_SCHEMA,
  })
  async initiateUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitiateUploadDto,
  ): Promise<InitiateUploadResponseDto> {
    return this.videosService.initiateUpload(user.sub, dto);
  }

  @Get(':id')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get one of my videos',
    description:
      'Owner view of a video, used to follow its status (draft → processing → ready | failed).',
  })
  @ApiResponse({
    status: 200,
    description: 'Video details',
    type: VideoResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'id is not a UUID',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: "VIDEO_NOT_FOUND — unknown id or another user's video",
    schema: ERROR_SCHEMA,
  })
  async getVideo(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VideoResponseDto> {
    return this.videosService.getVideoDetails(user.sub, id);
  }

  @Get(':id/upload')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Resume an upload',
    description:
      'Lists the parts already stored and re-issues presigned URLs for the missing ones.',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload progress',
    type: UploadStatusResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'id is not a UUID',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: "VIDEO_NOT_FOUND — unknown id or another user's video",
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'UPLOAD_NOT_IN_PROGRESS — the video is no longer a draft',
    schema: ERROR_SCHEMA,
  })
  async getUploadStatus(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<UploadStatusResponseDto> {
    return this.videosService.getUploadStatus(user.sub, id);
  }

  @Post(':id/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete an upload',
    description:
      'Checks the declared parts against the storage, completes the multipart upload, moves the video to processing and enqueues its processing (metadata + thumbnail) in the background.',
  })
  @ApiResponse({
    status: 202,
    description: 'Upload completed; processing started',
    type: CompleteUploadResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed, or UPLOAD_INCOMPLETE — parts missing/invalid or size differs from the declared one',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: "VIDEO_NOT_FOUND — unknown id or another user's video",
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'UPLOAD_NOT_IN_PROGRESS — the video is no longer a draft',
    schema: ERROR_SCHEMA,
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteUploadDto,
  ): Promise<CompleteUploadResponseDto> {
    return this.videosService.completeUpload(user.sub, id, dto);
  }

  @Public()
  @Get(':slug/stream')
  @Redirect(undefined, HttpStatus.FOUND)
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Public. Redirects (302) to a short-lived presigned URL of a ready video; the storage answers Range requests with 206 Partial Content, so players stream without downloading the whole file.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the presigned stream URL',
    headers: REDIRECT_HEADERS,
  })
  @ApiResponse({
    status: 400,
    description: 'slug is not 11 characters [0-9A-Za-z]',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND — no video has this slug',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_NOT_READY — the video is not ready for playback',
    schema: ERROR_SCHEMA,
  })
  async stream(@Param() params: VideoSlugParamDto): Promise<{ url: string }> {
    return {
      url: await this.videosService.getPlaybackUrl(params.slug, 'stream'),
    };
  }

  @Public()
  @Get(':slug/download')
  @Redirect(undefined, HttpStatus.FOUND)
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Public. Redirects (302) to a short-lived presigned URL that serves the original file as an attachment with its original file name.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the presigned download URL',
    headers: REDIRECT_HEADERS,
  })
  @ApiResponse({
    status: 400,
    description: 'slug is not 11 characters [0-9A-Za-z]',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND — no video has this slug',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_NOT_READY — the video is not ready for playback',
    schema: ERROR_SCHEMA,
  })
  async download(@Param() params: VideoSlugParamDto): Promise<{ url: string }> {
    return {
      url: await this.videosService.getPlaybackUrl(params.slug, 'download'),
    };
  }
}
