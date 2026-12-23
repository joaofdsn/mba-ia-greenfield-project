import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ThrottlerStorageService } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../src/channels/entities/channel.entity';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { sendPresignedRequest } from '../src/test/presigned-request';
import {
  createVideoFixture,
  type MediaFixture,
} from '../src/test/video-fixtures';
import { Video } from '../src/videos/entities/video.entity';
import { VideoStatus } from '../src/videos/enums/video-status.enum';
import { createE2eApp, registerConfirmAndLogin } from './utils/e2e-app';

const PUBLIC_HOST = new URL(
  process.env.S3_PUBLIC_ENDPOINT ?? 'http://localhost:9000',
).host;

describe('GET /videos/:slug/stream and /download (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let throttlerStorage: ThrottlerStorageService;
  let videoRepository: Repository<Video>;
  let fixture: MediaFixture;
  let token: string;
  let channelId: string;

  beforeAll(async () => {
    ({ app, dataSource, throttlerStorage } = await createE2eApp());
    videoRepository = dataSource.getRepository(Video);
    fixture = createVideoFixture({ durationSeconds: 2 });
  });

  afterAll(async () => {
    fixture.remove();
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    throttlerStorage.storage.clear();
    token = await registerConfirmAndLogin(app, 'viewer@example.com');
    const channel = await dataSource
      .getRepository(Channel)
      .findOneByOrFail({ nickname: 'viewer' });
    channelId = channel.id;
  });

  async function insertVideo(status: VideoStatus): Promise<Video> {
    const id = randomUUID();
    const videoKey = `videos/${id}/original`;
    if (status === VideoStatus.READY) {
      await app
        .get(StorageService)
        .putObject(videoKey, fixture.buffer, 'video/mp4');
    }
    return videoRepository.save(
      videoRepository.create({
        id,
        channel_id: channelId,
        slug: id.replace(/-/g, '').slice(0, 11),
        title: 'aula',
        status,
        original_file_name: 'aula.mp4',
        content_type: 'video/mp4',
        size_bytes: fixture.buffer.length,
        video_key: videoKey,
      }),
    );
  }

  describe('a ready video', () => {
    it('redirects the stream to a public presigned URL that serves Range requests', async () => {
      const video = await insertVideo(VideoStatus.READY);

      const res = await request(app.getHttpServer())
        .get(`/videos/${video.slug}/stream`)
        .expect(302);

      const location = String(res.headers.location);
      expect(new URL(location).host).toBe(PUBLIC_HOST);
      const partial = await sendPresignedRequest(location, {
        headers: { range: 'bytes=0-1023' },
      });
      expect(partial.status).toBe(206);
      expect(partial.body).toHaveLength(1024);
      expect(partial.headers['content-range']).toBe(
        `bytes 0-1023/${fixture.buffer.length}`,
      );
    });

    it('redirects the download to a URL served as an attachment', async () => {
      const video = await insertVideo(VideoStatus.READY);

      const res = await request(app.getHttpServer())
        .get(`/videos/${video.slug}/download`)
        .expect(302);

      const file = await sendPresignedRequest(String(res.headers.location));
      expect(file.status).toBe(200);
      expect(file.headers['content-disposition']).toBe(
        'attachment; filename="aula.mp4"',
      );
      expect(file.body).toEqual(fixture.buffer);
    });
  });

  describe('an unavailable video', () => {
    it('returns 409 VIDEO_NOT_READY for draft and processing videos', async () => {
      const created = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({ fileName: 'a.mp4', fileSize: 10, contentType: 'video/mp4' })
        .expect(201);
      const processing = await insertVideo(VideoStatus.PROCESSING);

      for (const slug of [created.body.slug, processing.slug]) {
        const res = await request(app.getHttpServer())
          .get(`/videos/${slug}/stream`)
          .expect(409);
        expect(res.body.error).toBe('VIDEO_NOT_READY');
      }
      const download = await request(app.getHttpServer())
        .get(`/videos/${created.body.slug}/download`)
        .expect(409);
      expect(download.body.error).toBe('VIDEO_NOT_READY');
    });

    it('returns 404 VIDEO_NOT_FOUND for an unknown slug', async () => {
      const res = await request(app.getHttpServer())
        .get('/videos/zzzzzzzzzzz/stream')
        .expect(404);

      expect(res.body.error).toBe('VIDEO_NOT_FOUND');
    });

    it('returns 400 VALIDATION_ERROR for a malformed slug', async () => {
      const res = await request(app.getHttpServer())
        .get('/videos/not-a-slug!/download')
        .expect(400);

      expect(res.body.error).toBe('VALIDATION_ERROR');
    });
  });
});
