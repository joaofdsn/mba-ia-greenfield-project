import { randomBytes } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ThrottlerStorageService } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { sendPresignedRequest } from '../src/test/presigned-request';
import { Video } from '../src/videos/entities/video.entity';
import { VideoStatus } from '../src/videos/enums/video-status.enum';
import {
  createE2eApp,
  E2E_PART_SIZE_BYTES,
  registerConfirmAndLogin,
} from './utils/e2e-app';

const PUBLIC_HOST = new URL(
  process.env.S3_PUBLIC_ENDPOINT ?? 'http://localhost:9000',
).host;
const THREE_PART_FILE_SIZE = 3 * E2E_PART_SIZE_BYTES - 1;

interface CreatedVideo {
  id: string;
  slug: string;
  upload: { parts: { partNumber: number; url: string }[] };
}

describe('GET /videos/:id and GET /videos/:id/upload (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let throttlerStorage: ThrottlerStorageService;
  let ownerToken: string;
  let otherToken: string;
  let video: CreatedVideo;

  beforeAll(async () => {
    ({ app, dataSource, throttlerStorage } = await createE2eApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    throttlerStorage.storage.clear();
    ownerToken = await registerConfirmAndLogin(app, 'owner@example.com');
    otherToken = await registerConfirmAndLogin(app, 'other@example.com');
    throttlerStorage.storage.clear();

    const res = await request(app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fileName: 'aula.mp4',
        fileSize: THREE_PART_FILE_SIZE,
        contentType: 'video/mp4',
      })
      .expect(201);
    video = res.body as CreatedVideo;
  });

  const get = (path: string, token: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);

  describe('GET /videos/:id', () => {
    it('returns the draft to its owner', async () => {
      const res = await get(`/videos/${video.id}`, ownerToken).expect(200);

      expect(res.body).toMatchObject({
        id: video.id,
        slug: video.slug,
        status: 'draft',
        title: 'aula',
        originalFileName: 'aula.mp4',
        contentType: 'video/mp4',
        sizeBytes: THREE_PART_FILE_SIZE,
        durationSeconds: null,
        metadata: null,
        failureReason: null,
        thumbnailUrl: null,
      });
    });

    it("returns 404 VIDEO_NOT_FOUND for another user's video", async () => {
      const res = await get(`/videos/${video.id}`, otherToken).expect(404);

      expect(res.body.error).toBe('VIDEO_NOT_FOUND');
    });

    it('returns 400 VALIDATION_ERROR for a non-UUID id', async () => {
      const res = await get('/videos/not-a-uuid', ownerToken).expect(400);

      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('returns 401 without an access token', async () => {
      await request(app.getHttpServer()).get(`/videos/${video.id}`).expect(401);
    });
  });

  describe('GET /videos/:id/upload', () => {
    it('lists the uploaded part and re-issues URLs only for the missing ones', async () => {
      const part1 = video.upload.parts[0];
      const put = await sendPresignedRequest(part1.url, {
        method: 'PUT',
        body: randomBytes(E2E_PART_SIZE_BYTES),
      });
      expect(put.status).toBe(200);

      const res = await get(`/videos/${video.id}/upload`, ownerToken).expect(
        200,
      );

      expect(res.body).toMatchObject({
        id: video.id,
        status: 'draft',
        partSize: E2E_PART_SIZE_BYTES,
        partCount: 3,
        uploadedParts: [
          { partNumber: 1, etag: put.headers.etag, size: E2E_PART_SIZE_BYTES },
        ],
      });
      expect(
        res.body.parts.map((p: { partNumber: number }) => p.partNumber),
      ).toEqual([2, 3]);
      for (const part of res.body.parts) {
        expect(new URL(part.url).host).toBe(PUBLIC_HOST);
      }
    });

    it("returns 404 VIDEO_NOT_FOUND for another user's video", async () => {
      const res = await get(`/videos/${video.id}/upload`, otherToken).expect(
        404,
      );

      expect(res.body.error).toBe('VIDEO_NOT_FOUND');
    });

    it('returns 409 UPLOAD_NOT_IN_PROGRESS once the video left draft', async () => {
      await dataSource
        .getRepository(Video)
        .update({ id: video.id }, { status: VideoStatus.PROCESSING });

      const res = await get(`/videos/${video.id}/upload`, ownerToken).expect(
        409,
      );

      expect(res.body.error).toBe('UPLOAD_NOT_IN_PROGRESS');
    });
  });
});
