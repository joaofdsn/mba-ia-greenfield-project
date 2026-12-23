import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import {
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from '../videos.constants';
import {
  UnprocessableVideoError,
  VideoProcessingService,
  type ProcessingOutcome,
} from './video-processing.service';

/** `true` when BullMQ will not retry this job anymore. */
export function isFinalFailure(
  job: Pick<Job, 'attemptsMade' | 'opts'>,
  error: Error,
): boolean {
  if (error instanceof UnrecoverableError) return true;
  return job.attemptsMade >= (job.opts.attempts ?? 1);
}

/**
 * Consumer of `process-video`. Registered only by the worker process
 * (`WorkerModule`); the API only produces jobs.
 */
@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessingProcessor.name);

  constructor(private readonly processingService: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<ProcessingOutcome> {
    try {
      return await this.processingService.process(job.data.videoId);
    } catch (err) {
      if (err instanceof UnprocessableVideoError) {
        // Skips the remaining attempts: the file itself is the problem.
        throw new UnrecoverableError(err.message);
      }
      throw err;
    }
  }

  /**
   * Background handler: errors are logged, never rethrown (there is no caller
   * to propagate to). Transient failures with attempts left are retried by
   * BullMQ; only the final one marks the video `failed`.
   */
  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { videoId } = job.data;

    if (!isFinalFailure(job, error)) {
      this.logger.warn(
        `Video ${videoId} attempt ${job.attemptsMade} failed, will retry: ${error.message}`,
      );
      return;
    }

    this.logger.error(`Video ${videoId} failed: ${error.message}`);
    try {
      await this.processingService.markFailed(videoId, error.message);
    } catch (markErr) {
      this.logger.error(
        `Could not mark video ${videoId} as failed: ${String(markErr)}`,
      );
    }
  }
}
