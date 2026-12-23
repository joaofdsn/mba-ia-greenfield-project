import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../enums/video-status.enum';
import type { VideoMetadata } from '../entities/video.entity';

export class VideoResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'aZ3kP9xQ2Lm' })
  slug: string;

  @ApiProperty({ example: 'aula' })
  title: string;

  @ApiProperty({ enum: VideoStatus, enumName: 'VideoStatus' })
  status: VideoStatus;

  @ApiProperty({ example: 'aula.mp4' })
  originalFileName: string;

  @ApiProperty({ example: 'video/mp4' })
  contentType: string;

  @ApiProperty({ example: 150000000 })
  sizeBytes: number;

  @ApiProperty({ type: Number, nullable: true, example: 4.04 })
  durationSeconds: number | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description:
      'Normalized probe result: container, sizeBytes, bitRate, video { codec, width, height, frameRate }, audio { codec, sampleRate, channels }',
  })
  metadata: VideoMetadata | null;

  @ApiProperty({ type: String, nullable: true })
  failureReason: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Short-lived presigned URL of the JPEG thumbnail',
  })
  thumbnailUrl: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt: string;
}
