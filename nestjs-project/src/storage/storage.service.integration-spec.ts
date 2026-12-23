import { randomBytes, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import {
  DeleteBucketCommand,
  DeleteObjectCommand,
  ListBucketsCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { sendPresignedRequest } from '../test/presigned-request';
import { STORAGE_CLIENTS } from './storage.constants';
import { StorageModule } from './storage.module';
import { StorageRequestRejectedError, StorageService } from './storage.service';

const MIN_PART_SIZE = 5 * 1024 * 1024;
const URL_TTL_SECONDS = 300;
const PUBLIC_HOST = new URL(
  process.env.S3_PUBLIC_ENDPOINT ?? 'http://localhost:9000',
).host;
const INTERNAL_HOST = new URL(process.env.S3_ENDPOINT ?? 'http://minio:9000')
  .host;

async function bootStorage(): Promise<TestingModule> {
  const module = await Test.createTestingModule({
    imports: [StorageModule],
  }).compile();
  await module.init();
  return module;
}

describe('StorageService (integration)', () => {
  let module: TestingModule;
  let storage: StorageService;
  let internalClient: S3Client;
  let createdKeys: string[];

  const testKey = (name: string): string => {
    const key = `test/${randomUUID()}/${name}`;
    createdKeys.push(key);
    return key;
  };

  beforeAll(async () => {
    module = await bootStorage();
    storage = module.get(StorageService);
    internalClient = module.get(STORAGE_CLIENTS.INTERNAL);
  });

  beforeEach(() => {
    createdKeys = [];
  });

  afterEach(async () => {
    for (const key of createdKeys) {
      await internalClient.send(
        new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }),
      );
    }
  });

  afterAll(async () => {
    await module.close();
  });

  describe('multipart upload through presigned URLs', () => {
    it('should store an object uploaded in 2 parts with the summed ContentLength', async () => {
      const key = testKey('original');
      const part1 = randomBytes(MIN_PART_SIZE);
      const part2 = randomBytes(1024);
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      const etags: string[] = [];
      for (const [index, body] of [part1, part2].entries()) {
        const url = await storage.presignUploadPart(
          key,
          uploadId,
          index + 1,
          URL_TTL_SECONDS,
        );
        const res = await sendPresignedRequest(url, { method: 'PUT', body });
        expect(res.status).toBe(200);
        etags.push(String(res.headers.etag));
      }

      await storage.completeMultipartUpload(key, uploadId, [
        { partNumber: 2, etag: etags[1] },
        { partNumber: 1, etag: etags[0] },
      ]);

      expect(await storage.headObjectSize(key)).toBe(
        part1.length + part2.length,
      );
    });

    it('should list only the parts already uploaded, with ETag and size', async () => {
      const key = testKey('original');
      const part1 = randomBytes(MIN_PART_SIZE);
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      const url = await storage.presignUploadPart(
        key,
        uploadId,
        1,
        URL_TTL_SECONDS,
      );
      const res = await sendPresignedRequest(url, {
        method: 'PUT',
        body: part1,
      });

      const parts = await storage.listUploadedParts(key, uploadId);

      expect(parts).toEqual([
        { partNumber: 1, etag: res.headers.etag, size: part1.length },
      ]);
      await storage.abortMultipartUpload(key, uploadId);
    });

    it('should sign upload part URLs with the public endpoint host', async () => {
      const key = testKey('original');
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      const url = await storage.presignUploadPart(
        key,
        uploadId,
        1,
        URL_TTL_SECONDS,
      );

      expect(new URL(url).host).toBe(PUBLIC_HOST);
      expect(url).not.toContain(INTERNAL_HOST);
      await storage.abortMultipartUpload(key, uploadId);
    });

    it('should reject completion with a part that was never uploaded as a rejected request', async () => {
      const key = testKey('original');
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      await expect(
        storage.completeMultipartUpload(key, uploadId, [
          { partNumber: 1, etag: '"00000000000000000000000000000000"' },
        ]),
      ).rejects.toBeInstanceOf(StorageRequestRejectedError);
      await storage.abortMultipartUpload(key, uploadId);
    });
  });

  describe('object operations', () => {
    it('should serve a Range request on a presigned GET with 206 and exactly the requested bytes', async () => {
      const key = testKey('blob');
      const body = randomBytes(1000);
      await storage.putObject(key, body, 'video/mp4');

      const url = await storage.presignGet(key, {
        ttlSeconds: URL_TTL_SECONDS,
      });
      const res = await sendPresignedRequest(url, {
        headers: { range: 'bytes=0-99' },
      });

      expect(new URL(url).host).toBe(PUBLIC_HOST);
      expect(res.status).toBe(206);
      expect(res.body).toEqual(body.subarray(0, 100));
    });

    it('should serve a download URL as an attachment with the given file name and content type', async () => {
      const key = testKey('blob');
      await storage.putObject(key, randomBytes(10), 'application/octet-stream');

      const url = await storage.presignGet(key, {
        ttlSeconds: URL_TTL_SECONDS,
        contentType: 'video/mp4',
        downloadFileName: 'my clip.mp4',
      });
      const res = await sendPresignedRequest(url);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('video/mp4');
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="my clip.mp4"',
      );
    });

    it('should presign internal GETs reachable directly from the Compose network', async () => {
      const key = testKey('blob');
      const body = randomBytes(64);
      await storage.putObject(key, body, 'image/jpeg');

      const url = await storage.presignInternalGet(key, URL_TTL_SECONDS);
      const res = await fetch(url);

      expect(new URL(url).host).toBe(INTERNAL_HOST);
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer())).toEqual(body);
    });

    it('should return null as the size of a missing object', async () => {
      expect(await storage.headObjectSize(testKey('missing'))).toBeNull();
    });
  });

  describe('bucket bootstrap', () => {
    const originalBucket = process.env.S3_BUCKET;
    const freshBucket = `streamtube-test-${randomUUID().slice(0, 8)}`;

    afterAll(async () => {
      process.env.S3_BUCKET = originalBucket;
      await internalClient
        .send(new DeleteBucketCommand({ Bucket: freshBucket }))
        .catch(() => undefined);
    });

    it('should create a missing bucket and stay idempotent when initialized twice', async () => {
      process.env.S3_BUCKET = freshBucket;

      const first = await bootStorage();
      await first.close();
      const second = await bootStorage();
      await second.close();

      const { Buckets } = await internalClient.send(new ListBucketsCommand());
      const matches = (Buckets ?? []).filter((b) => b.Name === freshBucket);
      expect(matches).toHaveLength(1);
    });
  });
});
