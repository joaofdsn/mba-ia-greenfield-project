import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { StorageService } from '../../storage/storage.service';
import { Video } from '../entities/video.entity';
import { VideoStatus } from '../enums/video-status.enum';
import {
  MediaNotDecodableError,
  MediaProbeService,
} from './media-probe.service';
import { ThumbnailService } from './thumbnail.service';
import {
  UnprocessableVideoError,
  VideoProcessingService,
} from './video-processing.service';

const VIDEO_ID = 'video-1';
const INPUT_URL = 'http://minio:9000/streamtube/videos/video-1/original?sig';
const METADATA = {
  container: 'mov,mp4,m4a,3gp,3g2,mj2',
  sizeBytes: 1000,
  bitRate: 2000,
  video: { codec: 'h264', width: 640, height: 360, frameRate: 25 },
  audio: null,
};

describe('VideoProcessingService', () => {
  let service: VideoProcessingService;
  const calls: string[] = [];
  const videoRepository = { findOne: jest.fn(), update: jest.fn() };
  const storageService = {
    presignInternalGet: jest.fn(),
    putObject: jest.fn(),
  };
  const mediaProbeService = { probe: jest.fn() };
  const thumbnailService = { extractFrame: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    calls.length = 0;
    videoRepository.findOne.mockResolvedValue(
      Object.assign(new Video(), {
        id: VIDEO_ID,
        status: VideoStatus.PROCESSING,
        video_key: 'videos/video-1/original',
      }),
    );
    storageService.presignInternalGet.mockResolvedValue(INPUT_URL);
    mediaProbeService.probe.mockImplementation(() => {
      calls.push('probe');
      return Promise.resolve({
        durationSeconds: 4,
        hasVideoStream: true,
        metadata: METADATA,
      });
    });
    thumbnailService.extractFrame.mockImplementation(() => {
      calls.push('thumbnail');
      return Promise.resolve(Buffer.from([0xff, 0xd8]));
    });
    storageService.putObject.mockImplementation(() => {
      calls.push('putObject');
      return Promise.resolve();
    });
    videoRepository.update.mockImplementation(() => {
      calls.push('update');
      return Promise.resolve({ affected: 1 });
    });

    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingService,
        { provide: getRepositoryToken(Video), useValue: videoRepository },
        { provide: StorageService, useValue: storageService },
        { provide: MediaProbeService, useValue: mediaProbeService },
        { provide: ThumbnailService, useValue: thumbnailService },
      ],
    }).compile();
    service = module.get(VideoProcessingService);
  });

  it('should probe, store the thumbnail and then mark the video ready', async () => {
    await expect(service.process(VIDEO_ID)).resolves.toBe('ready');

    expect(calls).toEqual(['probe', 'thumbnail', 'putObject', 'update']);
    expect(mediaProbeService.probe).toHaveBeenCalledWith(INPUT_URL);
    expect(thumbnailService.extractFrame).toHaveBeenCalledWith(INPUT_URL, 0.4);
    expect(storageService.putObject).toHaveBeenCalledWith(
      'thumbnails/video-1.jpg',
      expect.any(Buffer),
      'image/jpeg',
    );
    expect(videoRepository.update).toHaveBeenCalledWith(
      { id: VIDEO_ID, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.READY,
        duration_seconds: 4,
        metadata: METADATA,
        thumbnail_key: 'thumbnails/video-1.jpg',
        failure_reason: null,
      },
    );
  });

  it.each([VideoStatus.READY, VideoStatus.FAILED, VideoStatus.DRAFT])(
    'should skip a video in status %s without touching storage or FFmpeg',
    async (status) => {
      videoRepository.findOne.mockResolvedValue({ id: VIDEO_ID, status });

      await expect(service.process(VIDEO_ID)).resolves.toBe('skipped');

      expect(storageService.presignInternalGet).not.toHaveBeenCalled();
      expect(mediaProbeService.probe).not.toHaveBeenCalled();
      expect(videoRepository.update).not.toHaveBeenCalled();
    },
  );

  it('should skip a video that no longer exists', async () => {
    videoRepository.findOne.mockResolvedValue(null);

    await expect(service.process(VIDEO_ID)).resolves.toBe('skipped');
  });

  it('should fail unrecoverably when the file has no video stream', async () => {
    mediaProbeService.probe.mockResolvedValue({
      durationSeconds: 2,
      hasVideoStream: false,
      metadata: METADATA,
    });

    await expect(service.process(VIDEO_ID)).rejects.toBeInstanceOf(
      UnprocessableVideoError,
    );
    expect(thumbnailService.extractFrame).not.toHaveBeenCalled();
    expect(videoRepository.update).not.toHaveBeenCalled();
  });

  it('should fail unrecoverably when the file is not decodable media', async () => {
    mediaProbeService.probe.mockRejectedValue(
      new MediaNotDecodableError('Invalid data'),
    );

    await expect(service.process(VIDEO_ID)).rejects.toBeInstanceOf(
      UnprocessableVideoError,
    );
  });

  it('should propagate other probe errors so the job is retried', async () => {
    const transient = new Error('Connection refused');
    mediaProbeService.probe.mockRejectedValue(transient);

    await expect(service.process(VIDEO_ID)).rejects.toBe(transient);
  });

  it('should mark failed only from processing, truncating the reason to 500 chars', async () => {
    await service.markFailed(VIDEO_ID, 'x'.repeat(600));

    expect(videoRepository.update).toHaveBeenCalledWith(
      { id: VIDEO_ID, status: VideoStatus.PROCESSING },
      { status: VideoStatus.FAILED, failure_reason: 'x'.repeat(500) },
    );
  });
});
