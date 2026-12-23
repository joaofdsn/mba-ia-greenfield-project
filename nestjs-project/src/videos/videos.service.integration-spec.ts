import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import { QueueRootModule } from '../queue/queue-root.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { sendPresignedRequest } from '../test/presigned-request';
import { User } from '../users/entities/user.entity';
import { Video } from './entities/video.entity';
import { VideoStatus } from './enums/video-status.enum';
import { VIDEO_PROCESSING_QUEUE } from './videos.constants';
import { UploadIncompleteException } from './videos.exceptions';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const PART_SIZE = 5 * 1024 * 1024;

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let dataSource: DataSource;
  let queue: Queue;
  let userId: string;
  let channelId: string;
  let counter = 0;

  beforeAll(async () => {
    process.env.VIDEO_UPLOAD_PART_SIZE_BYTES = String(PART_SIZE);
    module = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        QueueRootModule,
        VideosModule,
      ],
    }).compile();
    await module.init();
    service = module.get(VideosService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    const user = await dataSource.getRepository(User).save({
      email: `videos_int_${++counter}@example.com`,
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'owner',
      nickname: `videosint${counter}`,
      user_id: user.id,
    });
    userId = user.id;
    channelId = channel.id;
  });

  const initiate = (fileSize: number) =>
    service.initiateUpload(userId, {
      fileName: 'aula.mp4',
      fileSize,
      contentType: 'video/mp4',
    });

  describe('initiateUpload', () => {
    it('should persist the draft with upload id and storage key in the user channel', async () => {
      const result = await initiate(2 * PART_SIZE);

      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: result.id });
      expect(row).toMatchObject({
        channel_id: channelId,
        status: VideoStatus.DRAFT,
        slug: result.slug,
        title: 'aula',
        size_bytes: 2 * PART_SIZE,
        video_key: `videos/${result.id}/original`,
      });
      expect(row.upload_id).toEqual(expect.any(String));
    });

    it('should return presigned part URLs the storage accepts', async () => {
      const result = await initiate(PART_SIZE + 10);

      for (const part of result.upload.parts) {
        const size = part.partNumber === 1 ? PART_SIZE : 10;
        const res = await sendPresignedRequest(part.url, {
          method: 'PUT',
          body: randomBytes(size),
        });
        expect(res.status).toBe(200);
      }

      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: result.id });
      const parts = await storage.listUploadedParts(
        row.video_key,
        row.upload_id!,
      );
      expect(parts.map((p) => p.partNumber)).toEqual([1, 2]);
    });

    it('should abort the multipart upload when the draft cannot be persisted', async () => {
      const createSpy = jest.spyOn(storage, 'createMultipartUpload');
      jest
        .spyOn(dataSource, 'transaction')
        .mockRejectedValueOnce(new Error('insert failed'));

      await expect(initiate(PART_SIZE)).rejects.toThrow('insert failed');

      const [videoKey] = createSpy.mock.calls[0];
      const uploadId = await createSpy.mock.results[0].value;
      await expect(
        storage.listUploadedParts(videoKey, uploadId),
      ).rejects.toThrow(/upload/i);
      expect(await dataSource.getRepository(Video).count()).toBe(0);
      createSpy.mockRestore();
    });
  });

  describe('getUploadStatus', () => {
    it('should list the uploaded part and presign only the missing ones', async () => {
      const result = await initiate(3 * PART_SIZE - 1);
      const put = await sendPresignedRequest(result.upload.parts[0].url, {
        method: 'PUT',
        body: randomBytes(PART_SIZE),
      });

      const status = await service.getUploadStatus(userId, result.id);

      expect(status.uploadedParts).toEqual([
        { partNumber: 1, etag: put.headers.etag, size: PART_SIZE },
      ]);
      expect(status.parts.map((p) => p.partNumber)).toEqual([2, 3]);
    });
  });

  describe('completeUpload', () => {
    async function uploadParts(
      parts: { partNumber: number; url: string }[],
      sizes: number[],
    ): Promise<{ partNumber: number; etag: string }[]> {
      const uploaded: { partNumber: number; etag: string }[] = [];
      for (const [index, part] of parts.entries()) {
        const res = await sendPresignedRequest(part.url, {
          method: 'PUT',
          body: randomBytes(sizes[index]),
        });
        uploaded.push({
          partNumber: part.partNumber,
          etag: String(res.headers.etag),
        });
      }
      return uploaded;
    }

    it('should store the object, move the video to processing and enqueue the job', async () => {
      const fileSize = PART_SIZE + 100;
      const result = await initiate(fileSize);
      const parts = await uploadParts(result.upload.parts, [PART_SIZE, 100]);

      const completed = await service.completeUpload(userId, result.id, {
        parts,
      });

      expect(completed.status).toBe(VideoStatus.PROCESSING);
      expect(await storage.headObjectSize(`videos/${result.id}/original`)).toBe(
        fileSize,
      );
      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: result.id });
      expect(row.status).toBe(VideoStatus.PROCESSING);
      expect(row.upload_id).toBeNull();
      const job = await queue.getJob(result.id);
      expect(job?.data).toEqual({ videoId: result.id });
    });

    it('should keep the draft resumable when a part is missing', async () => {
      const result = await initiate(PART_SIZE + 100);
      const [part1] = await uploadParts(result.upload.parts.slice(0, 1), [
        PART_SIZE,
      ]);

      await expect(
        service.completeUpload(userId, result.id, {
          parts: [part1, { partNumber: 2, etag: '"made-up"' }],
        }),
      ).rejects.toBeInstanceOf(UploadIncompleteException);

      const status = await service.getUploadStatus(userId, result.id);
      expect(status.status).toBe(VideoStatus.DRAFT);
      expect(status.parts.map((p) => p.partNumber)).toEqual([2]);
      expect(await queue.getJob(result.id)).toBeUndefined();
    });
  });

  describe('getPlaybackUrl', () => {
    it('should serve Range requests on the stream URL and attachments on the download URL', async () => {
      const result = await initiate(10);
      const body = randomBytes(4096);
      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: result.id });
      await storage.putObject(row.video_key, body, 'video/mp4');
      await dataSource
        .getRepository(Video)
        .update(
          { id: result.id },
          { status: VideoStatus.READY, upload_id: null },
        );

      const streamUrl = await service.getPlaybackUrl(result.slug, 'stream');
      const stream = await sendPresignedRequest(streamUrl, {
        headers: { range: 'bytes=0-1023' },
      });
      const downloadUrl = await service.getPlaybackUrl(result.slug, 'download');
      const download = await sendPresignedRequest(downloadUrl);

      expect(stream.status).toBe(206);
      expect(stream.body).toHaveLength(1024);
      expect(stream.headers['content-range']).toBe('bytes 0-1023/4096');
      expect(stream.headers['content-type']).toBe('video/mp4');
      expect(download.headers['content-disposition']).toBe(
        'attachment; filename="aula.mp4"',
      );
    });
  });
});
