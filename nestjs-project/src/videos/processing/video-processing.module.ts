import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StorageModule } from '../../storage/storage.module';
import { Video } from '../entities/video.entity';
import { FfmpegRunner } from './ffmpeg-runner';
import { MediaProbeService } from './media-probe.service';
import { ThumbnailService } from './thumbnail.service';
import { VideoProcessingQueueModule } from './video-processing-queue.module';
import { VideoProcessingProcessor } from './video-processing.processor';
import { VideoProcessingService } from './video-processing.service';

/**
 * Consumer side of `video-processing`: FFmpeg services and the BullMQ
 * processor. Imported only by the worker (`WorkerModule`).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    StorageModule,
    VideoProcessingQueueModule,
  ],
  providers: [
    FfmpegRunner,
    MediaProbeService,
    ThumbnailService,
    VideoProcessingService,
    VideoProcessingProcessor,
  ],
})
export class VideoProcessingModule {}
