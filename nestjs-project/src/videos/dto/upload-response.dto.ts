import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../enums/video-status.enum';

export class UploadPartUrlDto {
  @ApiProperty({ example: 1, description: '1-based part number' })
  partNumber: number;

  @ApiProperty({
    description:
      'Presigned URL: PUT the part bytes here and keep the returned ETag header',
  })
  url: string;
}

export class UploadedPartDto {
  @ApiProperty({ example: 1 })
  partNumber: number;

  @ApiProperty({ example: '"9b2cf535f27731c974343645a3985328"' })
  etag: string;

  @ApiProperty({ example: 67108864, description: 'Stored part size in bytes' })
  size: number;
}

export class UploadSessionDto {
  @ApiProperty({ example: 67108864, description: 'Part size in bytes' })
  partSize: number;

  @ApiProperty({ example: 3 })
  partCount: number;

  @ApiProperty({ type: [UploadPartUrlDto] })
  parts: UploadPartUrlDto[];

  @ApiProperty({ format: 'date-time', description: 'When the URLs expire' })
  expiresAt: string;
}

export class InitiateUploadResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'aZ3kP9xQ2Lm' })
  slug: string;

  @ApiProperty({ example: 'aula' })
  title: string;

  @ApiProperty({ enum: [VideoStatus.DRAFT], example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ type: UploadSessionDto })
  upload: UploadSessionDto;
}

export class UploadStatusResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: [VideoStatus.DRAFT], example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ example: 67108864 })
  partSize: number;

  @ApiProperty({ example: 3 })
  partCount: number;

  @ApiProperty({ type: [UploadedPartDto] })
  uploadedParts: UploadedPartDto[];

  @ApiProperty({
    type: [UploadPartUrlDto],
    description: 'Presigned URLs only for the parts not uploaded yet',
  })
  parts: UploadPartUrlDto[];

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;
}

export class CompleteUploadResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'aZ3kP9xQ2Lm' })
  slug: string;

  @ApiProperty({
    enum: [VideoStatus.PROCESSING],
    example: VideoStatus.PROCESSING,
  })
  status: VideoStatus;
}
