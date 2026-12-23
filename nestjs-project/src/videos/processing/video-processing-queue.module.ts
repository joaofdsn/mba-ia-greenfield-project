import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import videosConfig from '../../config/videos.config';
import {
  VIDEO_PROCESSING_JOB_OPTIONS,
  VIDEO_PROCESSING_QUEUE,
} from '../videos.constants';
import { VideoProcessingProducer } from './video-processing.producer';

/**
 * The `video-processing` queue and its producer. Consumers are registered
 * only by the worker process (see `WorkerModule`).
 */
@Module({
  imports: [
    BullModule.registerQueueAsync({
      name: VIDEO_PROCESSING_QUEUE,
      imports: [ConfigModule.forFeature(videosConfig)],
      inject: [videosConfig.KEY],
      useFactory: (config: ConfigType<typeof videosConfig>) => ({
        defaultJobOptions: {
          attempts: config.processingAttempts,
          backoff: {
            type: 'exponential',
            delay: VIDEO_PROCESSING_JOB_OPTIONS.BACKOFF_DELAY_MS,
          },
          removeOnComplete: true,
          removeOnFail: {
            count: VIDEO_PROCESSING_JOB_OPTIONS.KEEP_FAILED_JOBS,
          },
        },
      }),
    }),
  ],
  providers: [VideoProcessingProducer],
  exports: [BullModule, VideoProcessingProducer],
})
export class VideoProcessingQueueModule {}
