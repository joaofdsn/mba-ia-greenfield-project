import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StorageService } from '../../storage/storage.service';
import { Video, type VideoMetadata } from '../entities/video.entity';
import { VideoStatus } from '../enums/video-status.enum';
import {
  THUMBNAIL_CONTENT_TYPE,
  VIDEO_FAILURE_REASON_MAX_LENGTH,
  VIDEO_STORAGE_KEYS,
} from '../videos.constants';
import {
  MediaNotDecodableError,
  MediaProbeService,
} from './media-probe.service';
import { PROCESSING_INPUT_URL_TTL_SECONDS } from './processing.constants';
import { ThumbnailService, thumbnailTimestamp } from './thumbnail.service';

/** Retrying cannot help: the stored file has no decodable video stream. */
export class UnprocessableVideoError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = UnprocessableVideoError.name;
  }
}

export type ProcessingOutcome = 'ready' | 'skipped';

interface ReadyFields {
  durationSeconds: number | null;
  metadata: VideoMetadata;
  thumbnailKey: string;
}

/**
 * Worker-side processing of one video: probe → thumbnail → `ready`.
 * Idempotent under at-least-once delivery: only acts on `processing` rows and
 * every status write is conditional on `status = 'processing'`.
 */
@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly mediaProbeService: MediaProbeService,
    private readonly thumbnailService: ThumbnailService,
  ) {}

  async process(videoId: string): Promise<ProcessingOutcome> {
    const video = await this.videoRepository.findOne({
      where: { id: videoId },
    });
    if (!video || video.status !== VideoStatus.PROCESSING) {
      this.logger.warn(
        `Skipping video ${videoId}: ${video ? `status is ${video.status}` : 'not found'}`,
      );
      return 'skipped';
    }

    // FFmpeg reads straight from the storage (HTTP range requests), no copy.
    const input = await this.storageService.presignInternalGet(
      video.video_key,
      PROCESSING_INPUT_URL_TTL_SECONDS,
    );
    const probe = await this.probe(input);
    if (!probe.hasVideoStream) {
      throw new UnprocessableVideoError('No decodable video stream found');
    }

    const jpeg = await this.thumbnailService.extractFrame(
      input,
      thumbnailTimestamp(probe.durationSeconds),
    );
    const thumbnailKey = VIDEO_STORAGE_KEYS.thumbnail(video.id);
    await this.storageService.putObject(
      thumbnailKey,
      jpeg,
      THUMBNAIL_CONTENT_TYPE,
    );

    await this.markReady(video.id, {
      durationSeconds: probe.durationSeconds,
      metadata: probe.metadata,
      thumbnailKey,
    });
    return 'ready';
  }

  async markFailed(videoId: string, reason: string): Promise<void> {
    await this.videoRepository.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.FAILED,
        failure_reason: reason.slice(0, VIDEO_FAILURE_REASON_MAX_LENGTH),
      },
    );
  }

  private async markReady(videoId: string, fields: ReadyFields): Promise<void> {
    await this.videoRepository.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.READY,
        duration_seconds: fields.durationSeconds,
        metadata: fields.metadata,
        thumbnail_key: fields.thumbnailKey,
        failure_reason: null,
      },
    );
  }

  private async probe(input: string) {
    try {
      return await this.mediaProbeService.probe(input);
    } catch (err) {
      if (err instanceof MediaNotDecodableError) {
        throw new UnprocessableVideoError(err.message);
      }
      throw err;
    }
  }
}
