import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videosConfig from '../config/videos.config';
import { isUniqueViolationOnColumn } from '../database/postgres-errors';
import {
  StorageRequestRejectedError,
  StorageService,
} from '../storage/storage.service';
import type { UploadedPart } from '../storage/storage.types';
import type { CompleteUploadDto } from './dto/complete-upload.dto';
import type { InitiateUploadDto } from './dto/initiate-upload.dto';
import type {
  CompleteUploadResponseDto,
  InitiateUploadResponseDto,
  UploadPartUrlDto,
  UploadStatusResponseDto,
} from './dto/upload-response.dto';
import type { VideoResponseDto } from './dto/video-response.dto';
import { Video } from './entities/video.entity';
import { VideoStatus } from './enums/video-status.enum';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { generateVideoSlug } from './video-slug.util';
import {
  ALLOWED_VIDEO_CONTENT_TYPES,
  THUMBNAIL_CONTENT_TYPE,
  VIDEO_SLUG,
  VIDEO_STORAGE_KEYS,
  VIDEO_TITLE_MAX_LENGTH,
} from './videos.constants';
import {
  UnsupportedVideoTypeException,
  UploadIncompleteException,
  UploadNotInProgressException,
  VideoNotFoundException,
  VideoNotReadyException,
  VideoTooLargeException,
} from './videos.exceptions';

const SLUG_COLUMN = 'slug';

export type PlaybackMode = 'stream' | 'download';

/** `aula.final.mp4` → `aula.final`; falls back to the full name when empty. */
export function defaultTitleFromFileName(fileName: string): string {
  const withoutExtension = fileName.replace(/\.[^.]*$/, '').trim();
  const title = withoutExtension.length > 0 ? withoutExtension : fileName;
  return title.slice(0, VIDEO_TITLE_MAX_LENGTH);
}

/** ETags are compared without the surrounding quotes S3 adds. */
function normalizeEtag(etag: string): string {
  return etag.replace(/^"|"$/g, '');
}

function isAllowedContentType(contentType: string): boolean {
  return (ALLOWED_VIDEO_CONTENT_TYPES as readonly string[]).includes(
    contentType,
  );
}

type DraftFields = Pick<
  Video,
  | 'id'
  | 'channel_id'
  | 'title'
  | 'original_file_name'
  | 'content_type'
  | 'size_bytes'
  | 'video_key'
  | 'upload_id'
>;

@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly dataSource: DataSource,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    private readonly processingProducer: VideoProcessingProducer,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  /**
   * Pre-registers the video as a `draft` and opens a multipart upload whose
   * parts the client PUTs straight to the storage — bytes never hit the API.
   */
  async initiateUpload(
    userId: string,
    dto: InitiateUploadDto,
  ): Promise<InitiateUploadResponseDto> {
    if (dto.fileSize > this.config.maxUploadBytes) {
      throw new VideoTooLargeException();
    }
    if (!isAllowedContentType(dto.contentType)) {
      throw new UnsupportedVideoTypeException();
    }
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      throw new Error(`User ${userId} has no channel`);
    }

    const id = randomUUID();
    const videoKey = VIDEO_STORAGE_KEYS.original(id);
    const uploadId = await this.storageService.createMultipartUpload(
      videoKey,
      dto.contentType,
    );

    let video: Video;
    try {
      video = await this.insertDraft({
        id,
        channel_id: channel.id,
        title: dto.title ?? defaultTitleFromFileName(dto.fileName),
        original_file_name: dto.fileName,
        content_type: dto.contentType,
        size_bytes: dto.fileSize,
        video_key: videoKey,
        upload_id: uploadId,
      });
    } catch (err) {
      await this.abortUploadQuietly(videoKey, uploadId);
      throw err;
    }

    const partCount = this.partCountFor(video.size_bytes);
    return {
      id: video.id,
      slug: video.slug,
      title: video.title,
      status: video.status,
      upload: {
        partSize: this.config.uploadPartSizeBytes,
        partCount,
        parts: await this.presignParts(
          videoKey,
          uploadId,
          this.range(1, partCount),
        ),
        expiresAt: this.expiresAt(this.config.uploadUrlTtlSeconds),
      },
    };
  }

  /** The video when it belongs to the user's channel; never reveals others'. */
  async findOwnedVideo(userId: string, videoId: string): Promise<Video> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) throw new VideoNotFoundException();

    const video = await this.videoRepository.findOne({
      where: { id: videoId, channel_id: channel.id },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  async getVideoDetails(
    userId: string,
    videoId: string,
  ): Promise<VideoResponseDto> {
    const video = await this.findOwnedVideo(userId, videoId);
    const thumbnailUrl = video.thumbnail_key
      ? await this.storageService.presignGet(video.thumbnail_key, {
          ttlSeconds: this.config.playbackUrlTtlSeconds,
          contentType: THUMBNAIL_CONTENT_TYPE,
        })
      : null;

    return {
      id: video.id,
      slug: video.slug,
      title: video.title,
      status: video.status,
      originalFileName: video.original_file_name,
      contentType: video.content_type,
      sizeBytes: video.size_bytes,
      durationSeconds: video.duration_seconds,
      metadata: video.metadata,
      failureReason: video.failure_reason,
      thumbnailUrl,
      createdAt: video.created_at.toISOString(),
      updatedAt: video.updated_at.toISOString(),
    };
  }

  /**
   * Resume support: lists the parts already stored and re-issues presigned
   * URLs only for the missing ones.
   */
  async getUploadStatus(
    userId: string,
    videoId: string,
  ): Promise<UploadStatusResponseDto> {
    const video = await this.findOwnedVideo(userId, videoId);
    const uploadId = this.requireUploadInProgress(video);

    const uploadedParts = await this.storageService.listUploadedParts(
      video.video_key,
      uploadId,
    );
    const uploaded = new Set(uploadedParts.map((part) => part.partNumber));
    const partCount = this.partCountFor(video.size_bytes);
    const missing = this.range(1, partCount).filter((n) => !uploaded.has(n));

    return {
      id: video.id,
      status: video.status,
      partSize: this.config.uploadPartSizeBytes,
      partCount,
      uploadedParts,
      parts: await this.presignParts(video.video_key, uploadId, missing),
      expiresAt: this.expiresAt(this.config.uploadUrlTtlSeconds),
    };
  }

  /**
   * Explicit completion: checks the declared parts against the storage
   * (before completing, so a bad request leaves the draft resumable),
   * completes the multipart upload, moves draft → processing and enqueues
   * the processing job.
   */
  async completeUpload(
    userId: string,
    videoId: string,
    dto: CompleteUploadDto,
  ): Promise<CompleteUploadResponseDto> {
    const video = await this.findOwnedVideo(userId, videoId);
    const uploadId = this.requireUploadInProgress(video);

    const storedParts = await this.storageService.listUploadedParts(
      video.video_key,
      uploadId,
    );
    this.assertUploadComplete(video, dto, storedParts);

    try {
      await this.storageService.completeMultipartUpload(
        video.video_key,
        uploadId,
        dto.parts,
      );
    } catch (err) {
      if (err instanceof StorageRequestRejectedError) {
        throw new UploadIncompleteException();
      }
      throw err;
    }

    const { affected } = await this.videoRepository.update(
      { id: video.id, status: VideoStatus.DRAFT },
      { status: VideoStatus.PROCESSING, upload_id: null },
    );
    if (!affected) {
      // A concurrent completion already moved the video out of draft.
      throw new UploadNotInProgressException();
    }
    await this.processingProducer.enqueue(video.id);

    return { id: video.id, slug: video.slug, status: VideoStatus.PROCESSING };
  }

  /**
   * Public playback by slug: a short-lived presigned GET (public endpoint) of
   * the original file. The storage serves Range requests (206) itself.
   */
  async getPlaybackUrl(slug: string, mode: PlaybackMode): Promise<string> {
    const video = await this.videoRepository.findOne({ where: { slug } });
    if (!video) throw new VideoNotFoundException();
    if (video.status !== VideoStatus.READY) throw new VideoNotReadyException();

    return this.storageService.presignGet(video.video_key, {
      ttlSeconds: this.config.playbackUrlTtlSeconds,
      contentType: video.content_type,
      ...(mode === 'download' && {
        downloadFileName: video.original_file_name,
      }),
    });
  }

  /**
   * The declared parts must be exactly the parts the video needs, each one
   * stored with the declared ETag, adding up to the declared file size.
   */
  private assertUploadComplete(
    video: Video,
    dto: CompleteUploadDto,
    storedParts: UploadedPart[],
  ): void {
    const stored = new Map(storedParts.map((p) => [p.partNumber, p]));
    let totalSize = 0;

    for (const part of dto.parts) {
      const match = stored.get(part.partNumber);
      if (!match || normalizeEtag(match.etag) !== normalizeEtag(part.etag)) {
        throw new UploadIncompleteException();
      }
      totalSize += match.size;
    }
    const partCount = this.partCountFor(video.size_bytes);
    if (dto.parts.length !== partCount || totalSize !== video.size_bytes) {
      throw new UploadIncompleteException();
    }
  }

  /** Inserts the draft, retrying with a new slug on a (rare) collision. */
  private async insertDraft(fields: DraftFields): Promise<Video> {
    return this.dataSource.transaction(async (manager) => {
      for (let attempt = 1; ; attempt++) {
        const savepoint = `video_slug_attempt_${attempt}`;
        await manager.query(`SAVEPOINT ${savepoint}`);
        try {
          const saved = await manager.save(
            manager.create(Video, { ...fields, slug: generateVideoSlug() }),
          );
          await manager.query(`RELEASE SAVEPOINT ${savepoint}`);
          return saved;
        } catch (err) {
          await manager.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          const retryable =
            isUniqueViolationOnColumn(err, SLUG_COLUMN) &&
            attempt < VIDEO_SLUG.MAX_INSERT_ATTEMPTS;
          if (!retryable) throw err;
        }
      }
    });
  }

  /** Compensation for a failed draft insert; never masks the original error. */
  private async abortUploadQuietly(
    videoKey: string,
    uploadId: string,
  ): Promise<void> {
    try {
      await this.storageService.abortMultipartUpload(videoKey, uploadId);
    } catch (abortErr) {
      this.logger.error(
        `Could not abort multipart upload ${uploadId} of ${videoKey}: ${String(abortErr)}`,
      );
    }
  }

  private requireUploadInProgress(video: Video): string {
    if (video.status !== VideoStatus.DRAFT || !video.upload_id) {
      throw new UploadNotInProgressException();
    }
    return video.upload_id;
  }

  private async presignParts(
    videoKey: string,
    uploadId: string,
    partNumbers: number[],
  ): Promise<UploadPartUrlDto[]> {
    return Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await this.storageService.presignUploadPart(
          videoKey,
          uploadId,
          partNumber,
          this.config.uploadUrlTtlSeconds,
        ),
      })),
    );
  }

  private partCountFor(sizeBytes: number): number {
    return Math.ceil(sizeBytes / this.config.uploadPartSizeBytes);
  }

  private range(from: number, to: number): number[] {
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  }

  private expiresAt(ttlSeconds: number): string {
    return new Date(Date.now() + ttlSeconds * 1000).toISOString();
  }
}
