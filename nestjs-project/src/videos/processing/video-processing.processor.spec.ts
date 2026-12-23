import { Test } from '@nestjs/testing';
import { UnrecoverableError, type Job } from 'bullmq';
import type { ProcessVideoJobData } from '../videos.constants';
import { VideoProcessingProcessor } from './video-processing.processor';
import {
  UnprocessableVideoError,
  VideoProcessingService,
} from './video-processing.service';

function buildJob(
  attemptsMade: number,
  attempts = 3,
): Job<ProcessVideoJobData> {
  return {
    data: { videoId: 'video-1' },
    attemptsMade,
    opts: { attempts },
  } as Job<ProcessVideoJobData>;
}

describe('VideoProcessingProcessor', () => {
  let processor: VideoProcessingProcessor;
  const processingService = { process: jest.fn(), markFailed: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingProcessor,
        { provide: VideoProcessingService, useValue: processingService },
      ],
    }).compile();
    processor = module.get(VideoProcessingProcessor);
  });

  describe('process', () => {
    it('should delegate the job video id to the processing service', async () => {
      processingService.process.mockResolvedValue('ready');

      await expect(processor.process(buildJob(0))).resolves.toBe('ready');
      expect(processingService.process).toHaveBeenCalledWith('video-1');
    });

    it('should turn an unprocessable video into an UnrecoverableError', async () => {
      processingService.process.mockRejectedValue(
        new UnprocessableVideoError('No decodable video stream found'),
      );

      const promise = processor.process(buildJob(0));
      await expect(promise).rejects.toBeInstanceOf(UnrecoverableError);
      await expect(promise).rejects.toThrow('No decodable video stream found');
    });

    it('should rethrow other errors unchanged so BullMQ retries', async () => {
      const transient = new Error('timeout');
      processingService.process.mockRejectedValue(transient);

      await expect(processor.process(buildJob(0))).rejects.toBe(transient);
    });
  });

  describe('onFailed', () => {
    it('should not mark failed while attempts remain', async () => {
      await processor.onFailed(buildJob(1), new Error('timeout'));

      expect(processingService.markFailed).not.toHaveBeenCalled();
    });

    it('should mark failed once the last attempt failed', async () => {
      await processor.onFailed(buildJob(3), new Error('timeout'));

      expect(processingService.markFailed).toHaveBeenCalledWith(
        'video-1',
        'timeout',
      );
    });

    it('should mark failed immediately on an UnrecoverableError', async () => {
      await processor.onFailed(
        buildJob(1),
        new UnrecoverableError('No decodable video stream found'),
      );

      expect(processingService.markFailed).toHaveBeenCalledWith(
        'video-1',
        'No decodable video stream found',
      );
    });

    it('should treat a job without attempts option as a single attempt', async () => {
      const job = { ...buildJob(1), opts: {} } as Job<ProcessVideoJobData>;

      await processor.onFailed(job, new Error('boom'));

      expect(processingService.markFailed).toHaveBeenCalled();
    });

    it('should log instead of throwing when marking failed fails', async () => {
      processingService.markFailed.mockRejectedValue(new Error('db down'));

      await expect(
        processor.onFailed(buildJob(3), new Error('timeout')),
      ).resolves.toBeUndefined();
    });

    it('should ignore an event without job', async () => {
      await processor.onFailed(undefined, new Error('stalled'));

      expect(processingService.markFailed).not.toHaveBeenCalled();
    });
  });
});
