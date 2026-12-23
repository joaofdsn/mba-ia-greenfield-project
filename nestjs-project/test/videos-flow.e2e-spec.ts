import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorageService } from '@nestjs/throttler';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { sendPresignedRequest } from '../src/test/presigned-request';
import {
  createNonMediaFixture,
  createVideoFixture,
  type MediaFixture,
} from '../src/test/video-fixtures';
import { VIDEO_PROCESSING_QUEUE } from '../src/videos/videos.constants';
import { WorkerModule } from '../src/worker/worker.module';
import { createE2eApp, registerConfirmAndLogin } from './utils/e2e-app';

const POLL_INTERVAL_MS = 500;
const POLL_TIMEOUT_MS = 60_000;

interface VideoBody {
  id: string;
  slug: string;
  status: string;
  durationSeconds: number | null;
  metadata: Record<string, unknown> | null;
  failureReason: string | null;
  thumbnailUrl: string | null;
}

interface InitiateBody {
  id: string;
  slug: string;
  upload: { partSize: number; parts: { partNumber: number; url: string }[] };
}

describe('Video flow: upload → processing → streaming (e2e)', () => {
  let app: INestApplication<App>;
  let worker: INestApplicationContext;
  let dataSource: DataSource;
  let throttlerStorage: ThrottlerStorageService;
  let token: string;
  const fixtures: MediaFixture[] = [];

  beforeAll(async () => {
    ({ app, dataSource, throttlerStorage } = await createE2eApp());
    await app.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE)).obliterate({
      force: true,
    });
    // The worker runs in this process, against the same Compose services.
    const workerModule = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    worker = await workerModule.init();
  }, 60_000);

  afterAll(async () => {
    fixtures.forEach((f) => f.remove());
    await worker.close();
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    throttlerStorage.storage.clear();
    token = await registerConfirmAndLogin(app, 'creator@example.com');
  });

  const api = () => request(app.getHttpServer());

  /** Initiates the upload, PUTs every part straight to the storage, completes. */
  async function uploadVideo(
    fileName: string,
    fixture: MediaFixture,
  ): Promise<InitiateBody> {
    fixtures.push(fixture);
    const initiated = await api()
      .post('/videos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fileName,
        fileSize: fixture.buffer.length,
        contentType: 'video/mp4',
      })
      .expect(201);
    const body = initiated.body as InitiateBody;

    const parts: { partNumber: number; etag: string }[] = [];
    for (const part of body.upload.parts) {
      const start = (part.partNumber - 1) * body.upload.partSize;
      const res = await sendPresignedRequest(part.url, {
        method: 'PUT',
        body: fixture.buffer.subarray(start, start + body.upload.partSize),
      });
      expect(res.status).toBe(200);
      parts.push({
        partNumber: part.partNumber,
        etag: String(res.headers.etag),
      });
    }

    const completed = await api()
      .post(`/videos/${body.id}/upload/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ parts })
      .expect(202);
    expect(completed.body.status).toBe('processing');
    return body;
  }

  async function getVideo(id: string): Promise<VideoBody> {
    throttlerStorage.storage.clear();
    const res = await api()
      .get(`/videos/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return res.body as VideoBody;
  }

  async function waitForFinalStatus(id: string): Promise<VideoBody> {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    for (;;) {
      const video = await getVideo(id);
      if (video.status === 'ready' || video.status === 'failed') return video;
      if (Date.now() > deadline) {
        throw new Error(`Video ${id} still ${video.status} after timeout`);
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  }

  it('takes a video from draft to ready and serves stream, download and thumbnail', async () => {
    const fixture = createVideoFixture({ durationSeconds: 4 });
    const uploaded = await uploadVideo('aula.mp4', fixture);

    const video = await waitForFinalStatus(uploaded.id);

    expect(video.status).toBe('ready');
    expect(video.durationSeconds).toBeGreaterThan(0);
    expect(video.metadata).toMatchObject({
      video: { codec: 'h264', width: 640, height: 360 },
    });
    const thumbnail = await sendPresignedRequest(video.thumbnailUrl!);
    expect(thumbnail.status).toBe(200);
    expect(thumbnail.headers['content-type']).toBe('image/jpeg');

    const stream = await api().get(`/videos/${video.slug}/stream`).expect(302);
    const partial = await sendPresignedRequest(
      String(stream.headers.location),
      {
        headers: { range: 'bytes=0-1023' },
      },
    );
    expect(partial.status).toBe(206);
    expect(partial.body).toEqual(fixture.buffer.subarray(0, 1024));

    const download = await api()
      .get(`/videos/${video.slug}/download`)
      .expect(302);
    const file = await sendPresignedRequest(String(download.headers.location));
    expect(file.headers['content-disposition']).toBe(
      'attachment; filename="aula.mp4"',
    );
    expect(file.body).toEqual(fixture.buffer);
  });

  it('gives each video its own slug, each streaming its own file', async () => {
    const first = createVideoFixture({
      durationSeconds: 2,
      width: 320,
      height: 240,
    });
    const second = createVideoFixture({
      durationSeconds: 3,
      width: 480,
      height: 270,
    });
    const a = await uploadVideo('first.mp4', first);
    const b = await uploadVideo('second.mp4', second);
    await waitForFinalStatus(a.id);
    await waitForFinalStatus(b.id);

    expect(a.slug).not.toBe(b.slug);
    for (const [slug, fixture] of [
      [a.slug, first],
      [b.slug, second],
    ] as const) {
      const res = await api().get(`/videos/${slug}/download`).expect(302);
      const file = await sendPresignedRequest(String(res.headers.location));
      expect(file.body).toEqual(fixture.buffer);
    }
  });

  it('ends a non-video file declared as video/mp4 in failed with a reason', async () => {
    const uploaded = await uploadVideo('fake.mp4', createNonMediaFixture());

    const video = await waitForFinalStatus(uploaded.id);

    expect(video.status).toBe('failed');
    expect(video.failureReason).toEqual(expect.stringMatching(/\S/));
    expect(video.thumbnailUrl).toBeNull();
    const stream = await api().get(`/videos/${video.slug}/stream`).expect(409);
    expect(stream.body.error).toBe('VIDEO_NOT_READY');
  });
});
