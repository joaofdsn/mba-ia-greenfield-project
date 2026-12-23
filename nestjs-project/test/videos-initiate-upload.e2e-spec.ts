import { INestApplication } from '@nestjs/common';
import { ThrottlerStorageService } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { Channel } from '../src/channels/entities/channel.entity';
import { Video } from '../src/videos/entities/video.entity';
import { VIDEO_CONFIG_DEFAULTS } from '../src/config/videos.config';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  createE2eApp,
  E2E_PART_SIZE_BYTES,
  registerConfirmAndLogin,
} from './utils/e2e-app';

const PUBLIC_HOST = new URL(
  process.env.S3_PUBLIC_ENDPOINT ?? 'http://localhost:9000',
).host;
const MAX_UPLOAD_BYTES = Number(
  process.env.VIDEO_MAX_UPLOAD_BYTES ?? VIDEO_CONFIG_DEFAULTS.MAX_UPLOAD_BYTES,
);

describe('POST /videos (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let throttlerStorage: ThrottlerStorageService;
  let token: string;

  beforeAll(async () => {
    ({ app, dataSource, throttlerStorage } = await createE2eApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    throttlerStorage.storage.clear();
    token = await registerConfirmAndLogin(app, 'uploader@example.com');
  });

  const postVideo = (body: Record<string, unknown>, auth = true) => {
    const req = request(app.getHttpServer()).post('/videos');
    if (auth) req.set('Authorization', `Bearer ${token}`);
    return req.send(body);
  };

  const countVideos = (): Promise<number> =>
    dataSource.getRepository(Video).count();

  describe('starting an upload', () => {
    it('returns 201 with the draft and one presigned URL per part', async () => {
      const fileSize = 2 * E2E_PART_SIZE_BYTES + 1;

      const res = await postVideo({
        fileName: 'aula.mp4',
        fileSize,
        contentType: 'video/mp4',
      }).expect(201);

      expect(res.body).toMatchObject({
        status: 'draft',
        title: 'aula',
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        slug: expect.stringMatching(/^[0-9A-Za-z]{11}$/),
      });
      expect(res.body.upload.partSize).toBe(E2E_PART_SIZE_BYTES);
      expect(res.body.upload.partCount).toBe(3);
      expect(
        res.body.upload.parts.map((p: { partNumber: number }) => p.partNumber),
      ).toEqual([1, 2, 3]);
      expect(new Date(res.body.upload.expiresAt).toISOString()).toBe(
        res.body.upload.expiresAt,
      );
      for (const part of res.body.upload.parts) {
        expect(new URL(part.url).host).toBe(PUBLIC_HOST);
      }
    });

    it('persists the draft in the caller channel with upload id and storage key', async () => {
      const res = await postVideo({
        fileName: 'aula.mp4',
        fileSize: 1000,
        contentType: 'video/mp4',
      }).expect(201);

      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: res.body.id });
      const channel = await dataSource
        .getRepository(Channel)
        .findOneByOrFail({ id: video.channel_id });
      expect(video.status).toBe('draft');
      expect(video.upload_id).toEqual(expect.any(String));
      expect(video.video_key).toBe(`videos/${res.body.id}/original`);
      expect(video.size_bytes).toBe(1000);
      expect(channel.nickname).toBe('uploader');
    });

    it('uses an explicit title instead of the file name', async () => {
      const res = await postVideo({
        fileName: 'aula.mp4',
        fileSize: 1000,
        contentType: 'video/mp4',
        title: 'Minha aula',
      }).expect(201);

      expect(res.body.title).toBe('Minha aula');
      expect(res.body.upload.partCount).toBe(1);
    });

    it('gives two videos different slugs', async () => {
      const body = {
        fileName: 'a.mp4',
        fileSize: 10,
        contentType: 'video/mp4',
      };
      const first = await postVideo(body).expect(201);
      const second = await postVideo(body).expect(201);

      expect(first.body.slug).not.toBe(second.body.slug);
    });
  });

  describe('rejections', () => {
    it('returns 413 VIDEO_TOO_LARGE above the maximum size and creates nothing', async () => {
      const res = await postVideo({
        fileName: 'big.mp4',
        fileSize: MAX_UPLOAD_BYTES + 1,
        contentType: 'video/mp4',
      }).expect(413);

      expect(res.body).toMatchObject({
        statusCode: 413,
        error: 'VIDEO_TOO_LARGE',
      });
      expect(await countVideos()).toBe(0);
    });

    it('returns 415 UNSUPPORTED_VIDEO_TYPE for a non-video type and creates nothing', async () => {
      const res = await postVideo({
        fileName: 'doc.pdf',
        fileSize: 1000,
        contentType: 'application/pdf',
      }).expect(415);

      expect(res.body.error).toBe('UNSUPPORTED_VIDEO_TYPE');
      expect(await countVideos()).toBe(0);
    });

    it('returns 401 without an access token', async () => {
      await postVideo(
        { fileName: 'aula.mp4', fileSize: 1000, contentType: 'video/mp4' },
        false,
      ).expect(401);
    });

    it('returns 400 VALIDATION_ERROR when fileName is missing', async () => {
      const res = await postVideo({
        fileSize: 1000,
        contentType: 'video/mp4',
      }).expect(400);

      expect(res.body.error).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.message)).toBe(true);
    });
  });
});
