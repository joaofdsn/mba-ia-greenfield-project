import { setTimeout as sleep } from 'node:timers/promises';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  AbortMultipartUploadCommand,
  BucketAlreadyOwnedByYou,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import storageConfig from '../config/storage.config';
import {
  BUCKET_BOOTSTRAP,
  LIST_PARTS_PAGE_SIZE,
  STORAGE_CLIENTS,
} from './storage.constants';
import type {
  CompletedPart,
  PresignGetOptions,
  UploadedPart,
} from './storage.types';

const HTTP_NOT_FOUND = 404;
const HTTP_CLIENT_ERROR_MIN = 400;
const HTTP_SERVER_ERROR_MIN = 500;

function isNotFound(err: unknown): boolean {
  return (
    err instanceof S3ServiceException &&
    err.$metadata.httpStatusCode === HTTP_NOT_FOUND
  );
}

function isClientError(err: unknown): err is S3ServiceException {
  const status =
    err instanceof S3ServiceException ? err.$metadata.httpStatusCode : 0;
  return (
    status !== undefined &&
    status >= HTTP_CLIENT_ERROR_MIN &&
    status < HTTP_SERVER_ERROR_MIN
  );
}

/**
 * The storage refused a request because of its content (e.g. a multipart
 * completion with a missing or invalid part), as opposed to being unavailable.
 */
export class StorageRequestRejectedError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = StorageRequestRejectedError.name;
  }
}

/**
 * Builds an RFC 6266 `Content-Disposition: attachment` value. The quoted
 * `filename` keeps only safe ASCII; `filename*` carries the exact UTF-8 name.
 */
export function buildAttachmentDisposition(fileName: string): string {
  const asciiName = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const disposition = `attachment; filename="${asciiName}"`;
  if (asciiName === fileName) return disposition;
  return `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/**
 * Sole owner of object-storage access (S3 API). Server-side calls go through
 * the internal endpoint; every URL handed to a client is signed with the
 * public endpoint so it resolves outside the Compose network.
 */
@Injectable()
export class StorageService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorageService.name);
  private readonly bucket: string;

  constructor(
    @Inject(STORAGE_CLIENTS.INTERNAL) private readonly internalClient: S3Client,
    @Inject(STORAGE_CLIENTS.PUBLIC) private readonly publicClient: S3Client,
    @Inject(storageConfig.KEY) config: ConfigType<typeof storageConfig>,
  ) {
    this.bucket = config.bucket;
  }

  async onModuleInit(): Promise<void> {
    await this.ensureBucket();
  }

  onModuleDestroy(): void {
    this.internalClient.destroy();
    this.publicClient.destroy();
  }

  /**
   * Creates the bucket when missing. Retries while the storage is still
   * starting (MinIO has no Compose healthcheck to wait on).
   */
  async ensureBucket(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.createBucketIfMissing();
        return;
      } catch (err) {
        if (attempt >= BUCKET_BOOTSTRAP.MAX_ATTEMPTS) throw err;
        this.logger.warn(
          `Storage not ready (attempt ${attempt}/${BUCKET_BOOTSTRAP.MAX_ATTEMPTS}): ${String(err)}`,
        );
        await sleep(BUCKET_BOOTSTRAP.RETRY_DELAY_MS);
      }
    }
  }

  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<string> {
    const { UploadId } = await this.internalClient.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
      }),
    );
    if (!UploadId) {
      throw new Error(`Storage returned no UploadId for "${key}"`);
    }
    return UploadId;
  }

  async presignUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    ttlSeconds: number,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
      }),
      { expiresIn: ttlSeconds },
    );
  }

  async listUploadedParts(
    key: string,
    uploadId: string,
  ): Promise<UploadedPart[]> {
    const parts: UploadedPart[] = [];
    let marker: string | undefined;

    for (;;) {
      const page = await this.internalClient.send(
        new ListPartsCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          MaxParts: LIST_PARTS_PAGE_SIZE,
          PartNumberMarker: marker,
        }),
      );
      for (const part of page.Parts ?? []) {
        if (part.PartNumber === undefined || !part.ETag) continue;
        parts.push({
          partNumber: part.PartNumber,
          etag: part.ETag,
          size: part.Size ?? 0,
        });
      }
      if (!page.IsTruncated || !page.NextPartNumberMarker) break;
      marker = page.NextPartNumberMarker;
    }

    return parts.sort((a, b) => a.partNumber - b.partNumber);
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: CompletedPart[],
  ): Promise<void> {
    const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    try {
      await this.internalClient.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: ordered.map((part) => ({
              PartNumber: part.partNumber,
              ETag: part.etag,
            })),
          },
        }),
      );
    } catch (err) {
      // InvalidPart, InvalidPartOrder, EntityTooSmall, NoSuchUpload, ...
      if (isClientError(err)) {
        throw new StorageRequestRejectedError(err.name, err.message);
      }
      throw err;
    }
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    await this.internalClient.send(
      new AbortMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
      }),
    );
  }

  /** Client-facing presigned GET (public endpoint). */
  async presignGet(key: string, options: PresignGetOptions): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentType: options.contentType,
        ResponseContentDisposition:
          options.downloadFileName !== undefined
            ? buildAttachmentDisposition(options.downloadFileName)
            : undefined,
      }),
      { expiresIn: options.ttlSeconds },
    );
  }

  /** Server-side presigned GET (internal endpoint), e.g. as FFmpeg input. */
  async presignInternalGet(key: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(
      this.internalClient,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: ttlSeconds },
    );
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.internalClient.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  /** Size in bytes of a stored object, or `null` when it does not exist. */
  async headObjectSize(key: string): Promise<number | null> {
    try {
      const head = await this.internalClient.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return head.ContentLength ?? 0;
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  private async createBucketIfMissing(): Promise<void> {
    try {
      await this.internalClient.send(
        new HeadBucketCommand({ Bucket: this.bucket }),
      );
      return;
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }

    try {
      await this.internalClient.send(
        new CreateBucketCommand({ Bucket: this.bucket }),
      );
      this.logger.log(`Created storage bucket "${this.bucket}"`);
    } catch (err) {
      // Another process (API or worker) created it between HEAD and CREATE.
      if (err instanceof BucketAlreadyOwnedByYou) return;
      throw err;
    }
  }
}
