import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videosConfig from '../config/videos.config';
import {
  StorageRequestRejectedError,
  StorageService,
} from '../storage/storage.service';
import { Video } from './entities/video.entity';
import { VideoStatus } from './enums/video-status.enum';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { defaultTitleFromFileName, VideosService } from './videos.service';
import {
  UnsupportedVideoTypeException,
  UploadIncompleteException,
  UploadNotInProgressException,
  VideoNotFoundException,
  VideoNotReadyException,
  VideoTooLargeException,
} from './videos.exceptions';

const MiB = 1024 * 1024;
const CONFIG = {
  maxUploadBytes: 1000 * MiB,
  uploadPartSizeBytes: 64 * MiB,
  uploadUrlTtlSeconds: 3600,
  playbackUrlTtlSeconds: 900,
  processingAttempts: 3,
};
const USER_ID = 'user-1';
const CHANNEL = { id: 'channel-1', user_id: USER_ID };

function slugCollision(): QueryFailedError {
  return new QueryFailedError(
    'INSERT INTO "videos"',
    [],
    Object.assign(new Error('duplicate key'), {
      code: '23505',
      detail: 'Key (slug)=(abc) already exists.',
    }),
  );
}

function buildVideo(overrides: Partial<Video> = {}): Video {
  return Object.assign(new Video(), {
    id: 'video-1',
    channel_id: CHANNEL.id,
    slug: 'AbCdEfGhIjK',
    title: 'aula',
    status: VideoStatus.DRAFT,
    original_file_name: 'aula.mp4',
    content_type: 'video/mp4',
    size_bytes: 150 * MiB,
    video_key: 'videos/video-1/original',
    upload_id: 'upload-1',
    thumbnail_key: null,
    duration_seconds: null,
    metadata: null,
    failure_reason: null,
    created_at: new Date('2026-12-22T10:00:00Z'),
    updated_at: new Date('2026-12-22T10:00:00Z'),
    ...overrides,
  });
}

describe('VideosService', () => {
  let service: VideosService;
  const videoRepository = { findOne: jest.fn(), update: jest.fn() };
  const manager = {
    query: jest.fn(),
    create: jest.fn((_entity: unknown, data: Partial<Video>) => data),
    save: jest.fn(),
  };
  const dataSource = {
    transaction: jest.fn((cb: (m: typeof manager) => unknown) => cb(manager)),
  };
  const channelsService = { findByUserId: jest.fn() };
  const storageService = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    presignUploadPart: jest.fn(),
    listUploadedParts: jest.fn(),
    presignGet: jest.fn(),
    completeMultipartUpload: jest.fn(),
  };
  const processingProducer = { enqueue: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    channelsService.findByUserId.mockResolvedValue(CHANNEL);
    storageService.createMultipartUpload.mockResolvedValue('upload-1');
    storageService.presignUploadPart.mockImplementation(
      (_key: string, _uploadId: string, partNumber: number) =>
        Promise.resolve(`http://localhost:9000/part-${partNumber}`),
    );
    manager.save.mockImplementation((video: Partial<Video>) =>
      Promise.resolve(buildVideo(video)),
    );

    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: videoRepository },
        { provide: DataSource, useValue: dataSource },
        { provide: ChannelsService, useValue: channelsService },
        { provide: StorageService, useValue: storageService },
        { provide: VideoProcessingProducer, useValue: processingProducer },
        { provide: videosConfig.KEY, useValue: CONFIG },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  describe('defaultTitleFromFileName', () => {
    it('should drop only the last extension', () => {
      expect(defaultTitleFromFileName('aula.final.mp4')).toBe('aula.final');
    });

    it('should keep a name without extension', () => {
      expect(defaultTitleFromFileName('aula')).toBe('aula');
    });

    it('should fall back to the whole name when nothing precedes the extension', () => {
      expect(defaultTitleFromFileName('.mp4')).toBe('.mp4');
    });

    it('should truncate to 100 characters', () => {
      expect(defaultTitleFromFileName(`${'a'.repeat(150)}.mp4`)).toHaveLength(
        100,
      );
    });
  });

  describe('initiateUpload', () => {
    const dto = {
      fileName: 'aula.mp4',
      fileSize: 150 * MiB,
      contentType: 'video/mp4',
    };

    it('should reject a file above the configured maximum without touching storage', async () => {
      await expect(
        service.initiateUpload(USER_ID, {
          ...dto,
          fileSize: CONFIG.maxUploadBytes + 1,
        }),
      ).rejects.toBeInstanceOf(VideoTooLargeException);
      expect(storageService.createMultipartUpload).not.toHaveBeenCalled();
    });

    it('should accept a file exactly at the configured maximum', async () => {
      await expect(
        service.initiateUpload(USER_ID, {
          ...dto,
          fileSize: CONFIG.maxUploadBytes,
        }),
      ).resolves.toMatchObject({ status: VideoStatus.DRAFT });
    });

    it('should reject a content type outside the allowlist', async () => {
      await expect(
        service.initiateUpload(USER_ID, {
          ...dto,
          contentType: 'application/pdf',
        }),
      ).rejects.toBeInstanceOf(UnsupportedVideoTypeException);
      expect(storageService.createMultipartUpload).not.toHaveBeenCalled();
    });

    it('should default the title to the file name without extension', async () => {
      const result = await service.initiateUpload(USER_ID, dto);

      expect(result.title).toBe('aula');
    });

    it('should prefer an explicit title', async () => {
      const result = await service.initiateUpload(USER_ID, {
        ...dto,
        title: 'Minha aula',
      });

      expect(result.title).toBe('Minha aula');
    });

    it('should store the draft under videos/<id>/original with the multipart upload id', async () => {
      await service.initiateUpload(USER_ID, dto);

      const [[saved]] = manager.save.mock.calls as [[Video]];
      expect(saved.video_key).toBe(`videos/${saved.id}/original`);
      expect(saved.upload_id).toBe('upload-1');
      expect(saved.channel_id).toBe(CHANNEL.id);
      expect(storageService.createMultipartUpload).toHaveBeenCalledWith(
        saved.video_key,
        'video/mp4',
      );
    });

    it('should presign one URL per part, rounding the last part up', async () => {
      const result = await service.initiateUpload(USER_ID, dto);

      expect(result.upload.partCount).toBe(3);
      expect(result.upload.parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
      expect(result.upload.partSize).toBe(CONFIG.uploadPartSizeBytes);
    });

    it('should retry the insert with a new slug after a slug collision', async () => {
      manager.save.mockRejectedValueOnce(slugCollision());

      await service.initiateUpload(USER_ID, dto);

      expect(manager.save).toHaveBeenCalledTimes(2);
      const slugs = (manager.save.mock.calls as [Video][]).map(
        ([video]) => video.slug,
      );
      expect(slugs[0]).not.toBe(slugs[1]);
      expect(manager.query).toHaveBeenCalledWith(
        'ROLLBACK TO SAVEPOINT video_slug_attempt_1',
      );
    });

    it('should give up after the maximum number of slug collisions and abort the upload', async () => {
      manager.save.mockRejectedValue(slugCollision());

      await expect(service.initiateUpload(USER_ID, dto)).rejects.toBeInstanceOf(
        QueryFailedError,
      );
      expect(manager.save).toHaveBeenCalledTimes(5);
      expect(storageService.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/original$/),
        'upload-1',
      );
    });

    it('should abort the multipart upload and rethrow when the insert fails', async () => {
      const dbError = new Error('connection lost');
      manager.save.mockRejectedValue(dbError);

      await expect(service.initiateUpload(USER_ID, dto)).rejects.toBe(dbError);
      expect(manager.save).toHaveBeenCalledTimes(1);
      expect(storageService.abortMultipartUpload).toHaveBeenCalledTimes(1);
    });

    it('should keep the original error when the abort also fails', async () => {
      const dbError = new Error('connection lost');
      manager.save.mockRejectedValue(dbError);
      storageService.abortMultipartUpload.mockRejectedValue(
        new Error('storage down'),
      );

      await expect(service.initiateUpload(USER_ID, dto)).rejects.toBe(dbError);
    });
  });

  describe('findOwnedVideo', () => {
    it('should look the video up within the caller channel', async () => {
      const video = buildVideo();
      videoRepository.findOne.mockResolvedValue(video);

      await expect(service.findOwnedVideo(USER_ID, video.id)).resolves.toBe(
        video,
      );
      expect(videoRepository.findOne).toHaveBeenCalledWith({
        where: { id: video.id, channel_id: CHANNEL.id },
      });
    });

    it("should report another channel's video as not found", async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(
        service.findOwnedVideo(USER_ID, 'video-1'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it('should report not found when the user has no channel', async () => {
      channelsService.findByUserId.mockResolvedValue(null);

      await expect(
        service.findOwnedVideo(USER_ID, 'video-1'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
      expect(videoRepository.findOne).not.toHaveBeenCalled();
    });
  });

  describe('getVideoDetails', () => {
    it('should return a null thumbnailUrl when there is no thumbnail', async () => {
      videoRepository.findOne.mockResolvedValue(buildVideo());

      const details = await service.getVideoDetails(USER_ID, 'video-1');

      expect(details.thumbnailUrl).toBeNull();
      expect(storageService.presignGet).not.toHaveBeenCalled();
    });

    it('should presign the thumbnail when present', async () => {
      videoRepository.findOne.mockResolvedValue(
        buildVideo({
          status: VideoStatus.READY,
          thumbnail_key: 'thumbnails/video-1.jpg',
        }),
      );
      storageService.presignGet.mockResolvedValue('http://localhost:9000/t');

      const details = await service.getVideoDetails(USER_ID, 'video-1');

      expect(details.thumbnailUrl).toBe('http://localhost:9000/t');
      expect(storageService.presignGet).toHaveBeenCalledWith(
        'thumbnails/video-1.jpg',
        { ttlSeconds: CONFIG.playbackUrlTtlSeconds, contentType: 'image/jpeg' },
      );
    });
  });

  describe('getUploadStatus', () => {
    it('should presign only the parts not uploaded yet', async () => {
      videoRepository.findOne.mockResolvedValue(buildVideo());
      storageService.listUploadedParts.mockResolvedValue([
        { partNumber: 2, etag: '"e2"', size: 64 * MiB },
      ]);

      const status = await service.getUploadStatus(USER_ID, 'video-1');

      expect(status.partCount).toBe(3);
      expect(status.uploadedParts).toEqual([
        { partNumber: 2, etag: '"e2"', size: 64 * MiB },
      ]);
      expect(status.parts.map((p) => p.partNumber)).toEqual([1, 3]);
    });

    it('should reject a video that is no longer a draft', async () => {
      videoRepository.findOne.mockResolvedValue(
        buildVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      await expect(
        service.getUploadStatus(USER_ID, 'video-1'),
      ).rejects.toBeInstanceOf(UploadNotInProgressException);
      expect(storageService.listUploadedParts).not.toHaveBeenCalled();
    });
  });

  describe('completeUpload', () => {
    const PART = 64 * MiB;
    // 150 MiB → parts of 64 + 64 + 22 MiB
    const storedParts = [
      { partNumber: 1, etag: '"e1"', size: PART },
      { partNumber: 2, etag: '"e2"', size: PART },
      { partNumber: 3, etag: '"e3"', size: 22 * MiB },
    ];
    const allParts = storedParts.map(({ partNumber, etag }) => ({
      partNumber,
      etag,
    }));

    beforeEach(() => {
      videoRepository.findOne.mockResolvedValue(buildVideo());
      storageService.listUploadedParts.mockResolvedValue(storedParts);
      videoRepository.update.mockResolvedValue({ affected: 1 });
      storageService.completeMultipartUpload.mockResolvedValue(undefined);
      processingProducer.enqueue.mockResolvedValue(undefined);
    });

    it('should complete, move draft to processing and enqueue the job', async () => {
      const result = await service.completeUpload(USER_ID, 'video-1', {
        parts: allParts,
      });

      expect(result).toEqual({
        id: 'video-1',
        slug: 'AbCdEfGhIjK',
        status: VideoStatus.PROCESSING,
      });
      expect(storageService.completeMultipartUpload).toHaveBeenCalledWith(
        'videos/video-1/original',
        'upload-1',
        allParts,
      );
      expect(videoRepository.update).toHaveBeenCalledWith(
        { id: 'video-1', status: VideoStatus.DRAFT },
        { status: VideoStatus.PROCESSING, upload_id: null },
      );
      expect(processingProducer.enqueue).toHaveBeenCalledWith('video-1');
    });

    it('should enqueue only after the status transition', async () => {
      const order: string[] = [];
      videoRepository.update.mockImplementation(() => {
        order.push('update');
        return Promise.resolve({ affected: 1 });
      });
      processingProducer.enqueue.mockImplementation(() => {
        order.push('enqueue');
        return Promise.resolve();
      });

      await service.completeUpload(USER_ID, 'video-1', { parts: allParts });

      expect(order).toEqual(['update', 'enqueue']);
    });

    it('should accept ETags declared without quotes', async () => {
      await expect(
        service.completeUpload(USER_ID, 'video-1', {
          parts: allParts.map((p) => ({ ...p, etag: p.etag.slice(1, -1) })),
        }),
      ).resolves.toMatchObject({ status: VideoStatus.PROCESSING });
    });

    it('should reject a video that is no longer a draft', async () => {
      videoRepository.findOne.mockResolvedValue(
        buildVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      await expect(
        service.completeUpload(USER_ID, 'video-1', { parts: allParts }),
      ).rejects.toBeInstanceOf(UploadNotInProgressException);
      expect(storageService.completeMultipartUpload).not.toHaveBeenCalled();
    });

    it('should reject a declared part that is not stored, without completing', async () => {
      storageService.listUploadedParts.mockResolvedValue(
        storedParts.slice(0, 2),
      );

      await expect(
        service.completeUpload(USER_ID, 'video-1', { parts: allParts }),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
      expect(storageService.completeMultipartUpload).not.toHaveBeenCalled();
      expect(videoRepository.update).not.toHaveBeenCalled();
    });

    it('should reject a part whose ETag differs from the stored one', async () => {
      await expect(
        service.completeUpload(USER_ID, 'video-1', {
          parts: [allParts[0], allParts[1], { partNumber: 3, etag: '"x"' }],
        }),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
    });

    it('should reject when a needed part is left out of the list', async () => {
      await expect(
        service.completeUpload(USER_ID, 'video-1', {
          parts: allParts.slice(0, 2),
        }),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
    });

    it('should reject when the stored parts do not add up to the declared size', async () => {
      storageService.listUploadedParts.mockResolvedValue([
        ...storedParts.slice(0, 2),
        { partNumber: 3, etag: '"e3"', size: 10 * MiB },
      ]);

      await expect(
        service.completeUpload(USER_ID, 'video-1', { parts: allParts }),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
    });

    it('should map a storage rejection of the part list to UPLOAD_INCOMPLETE', async () => {
      storageService.completeMultipartUpload.mockRejectedValue(
        new StorageRequestRejectedError('InvalidPart', 'bad part'),
      );

      await expect(
        service.completeUpload(USER_ID, 'video-1', { parts: allParts }),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
      expect(videoRepository.update).not.toHaveBeenCalled();
    });

    it('should propagate storage outages unchanged', async () => {
      const outage = new Error('ECONNREFUSED');
      storageService.completeMultipartUpload.mockRejectedValue(outage);

      await expect(
        service.completeUpload(USER_ID, 'video-1', { parts: allParts }),
      ).rejects.toBe(outage);
    });

    it('should not enqueue when a concurrent completion already left draft', async () => {
      videoRepository.update.mockResolvedValue({ affected: 0 });

      await expect(
        service.completeUpload(USER_ID, 'video-1', { parts: allParts }),
      ).rejects.toBeInstanceOf(UploadNotInProgressException);
      expect(processingProducer.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('getPlaybackUrl', () => {
    const readyVideo = () =>
      buildVideo({ status: VideoStatus.READY, upload_id: null });

    beforeEach(() => {
      storageService.presignGet.mockResolvedValue('http://localhost:9000/v');
    });

    it('should report an unknown slug as not found', async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(
        service.getPlaybackUrl('zzzzzzzzzzz', 'stream'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.FAILED])(
      'should refuse playback of a %s video',
      async (status) => {
        videoRepository.findOne.mockResolvedValue(buildVideo({ status }));

        await expect(
          service.getPlaybackUrl('AbCdEfGhIjK', 'stream'),
        ).rejects.toBeInstanceOf(VideoNotReadyException);
        expect(storageService.presignGet).not.toHaveBeenCalled();
      },
    );

    it('should presign a stream URL with the video content type', async () => {
      videoRepository.findOne.mockResolvedValue(readyVideo());

      const url = await service.getPlaybackUrl('AbCdEfGhIjK', 'stream');

      expect(url).toBe('http://localhost:9000/v');
      expect(videoRepository.findOne).toHaveBeenCalledWith({
        where: { slug: 'AbCdEfGhIjK' },
      });
      expect(storageService.presignGet).toHaveBeenCalledWith(
        'videos/video-1/original',
        { ttlSeconds: CONFIG.playbackUrlTtlSeconds, contentType: 'video/mp4' },
      );
    });

    it('should presign a download URL as an attachment named after the original file', async () => {
      videoRepository.findOne.mockResolvedValue(readyVideo());

      await service.getPlaybackUrl('AbCdEfGhIjK', 'download');

      expect(storageService.presignGet).toHaveBeenCalledWith(
        'videos/video-1/original',
        {
          ttlSeconds: CONFIG.playbackUrlTtlSeconds,
          contentType: 'video/mp4',
          downloadFileName: 'aula.mp4',
        },
      );
    });
  });
});
