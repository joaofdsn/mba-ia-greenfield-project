import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { ThrottlerStorageService } from '@nestjs/throttler';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { sendPresignedRequest } from '../src/test/presigned-request';
import { Video } from '../src/videos/entities/video.entity';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
} from '../src/videos/videos.constants';
import {
  createE2eApp,
  E2E_PART_SIZE_BYTES,
  registerConfirmAndLogin,
} from './utils/e2e-app';

interface CreatedVideo {
  id: string;
  slug: string;
  upload: { parts: { partNumber: number; url: string }[] };
}

interface CompletedPart {
  partNumber: number;
  etag: string;
}

const LAST_PART_BYTES = 1024;
const FILE_SIZE = E2E_PART_SIZE_BYTES + LAST_PART_BYTES;

describe('POST /videos/:id/upload/complete (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let throttlerStorage: ThrottlerStorageService;
  let queue: Queue;
  let token: string;
  let video: CreatedVideo;

  beforeAll(async () => {
    ({ app, dataSource, throttlerStorage } = await createE2eApp());
    queue = app.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    throttlerStorage.storage.clear();
    token = await registerConfirmAndLogin(app, 'uploader@example.com');

    const res = await request(app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fileName: 'aula.mp4',
        fileSize: FILE_SIZE,
        contentType: 'video/mp4',
      })
      .expect(201);
    video = res.body as CreatedVideo;
  });

  async function uploadPart(partNumber: number): Promise<CompletedPart> {
    const size = partNumber === 1 ? E2E_PART_SIZE_BYTES : LAST_PART_BYTES;
    const part = video.upload.parts[partNumber - 1];
    const res = await sendPresignedRequest(part.url, {
      method: 'PUT',
      body: randomBytes(size),
    });
    expect(res.status).toBe(200);
    return { partNumber, etag: String(res.headers.etag) };
  }

  const complete = (parts: CompletedPart[]) =>
    request(app.getHttpServer())
      .post(`/videos/${video.id}/upload/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ parts });

  it('returns 202 processing, stores the object and enqueues process-video', async () => {
    const parts = [await uploadPart(1), await uploadPart(2)];

    const res = await complete(parts).expect(202);

    expect(res.body).toEqual({
      id: video.id,
      slug: video.slug,
      status: 'processing',
    });
    const storage = app.get(StorageService);
    expect(await storage.headObjectSize(`videos/${video.id}/original`)).toBe(
      FILE_SIZE,
    );
    const row = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(row.status).toBe('processing');
    expect(row.upload_id).toBeNull();
    const job = await queue.getJob(video.id);
    expect(job?.name).toBe(PROCESS_VIDEO_JOB);
    expect(job?.data).toEqual({ videoId: video.id });
  });

  it('returns 400 UPLOAD_INCOMPLETE with a missing part and keeps the draft resumable', async () => {
    const part1 = await uploadPart(1);

    const res = await complete([
      part1,
      { partNumber: 2, etag: '"0123456789abcdef0123456789abcdef"' },
    ]).expect(400);

    expect(res.body.error).toBe('UPLOAD_INCOMPLETE');
    const resume = await request(app.getHttpServer())
      .get(`/videos/${video.id}/upload`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(resume.body.status).toBe('draft');
    expect(
      resume.body.parts.map((p: { partNumber: number }) => p.partNumber),
    ).toEqual([2]);
  });

  it('returns 409 UPLOAD_NOT_IN_PROGRESS when completing twice', async () => {
    const parts = [await uploadPart(1), await uploadPart(2)];
    await complete(parts).expect(202);

    const res = await complete(parts).expect(409);

    expect(res.body.error).toBe('UPLOAD_NOT_IN_PROGRESS');
  });

  it('returns 400 VALIDATION_ERROR for an empty part list', async () => {
    const res = await complete([]).expect(400);

    expect(res.body.error).toBe('VALIDATION_ERROR');
  });

  it('returns 400 VALIDATION_ERROR for a repeated part number', async () => {
    const res = await complete([
      { partNumber: 1, etag: '"a"' },
      { partNumber: 1, etag: '"b"' },
    ]).expect(400);

    expect(res.body.error).toBe('VALIDATION_ERROR');
  });

  it("returns 404 VIDEO_NOT_FOUND for another user's video", async () => {
    const otherToken = await registerConfirmAndLogin(app, 'other@example.com');

    const res = await request(app.getHttpServer())
      .post(`/videos/${video.id}/upload/complete`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ parts: [{ partNumber: 1, etag: '"a"' }] })
      .expect(404);

    expect(res.body.error).toBe('VIDEO_NOT_FOUND');
  });
});
