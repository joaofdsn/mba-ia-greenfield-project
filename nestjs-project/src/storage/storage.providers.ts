import type { Provider } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { S3Client } from '@aws-sdk/client-s3';
import storageConfig from '../config/storage.config';
import { STORAGE_CLIENTS } from './storage.constants';

function buildS3Client(
  config: ConfigType<typeof storageConfig>,
  endpoint: string,
): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    forcePathStyle: config.forcePathStyle,
    // S3-compatible stores (MinIO) and plain HTTP clients holding a presigned
    // URL do not send the SDK's default flexible checksums.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

export const storageClientProviders: Provider[] = [
  {
    provide: STORAGE_CLIENTS.INTERNAL,
    inject: [storageConfig.KEY],
    useFactory: (config: ConfigType<typeof storageConfig>): S3Client =>
      buildS3Client(config, config.endpoint),
  },
  {
    provide: STORAGE_CLIENTS.PUBLIC,
    inject: [storageConfig.KEY],
    useFactory: (config: ConfigType<typeof storageConfig>): S3Client =>
      buildS3Client(config, config.publicEndpoint),
  },
];
