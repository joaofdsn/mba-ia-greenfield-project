import * as Joi from 'joi';
import { VIDEO_CONFIG_DEFAULTS } from './videos.config';

const S3_MIN_PART_SIZE_BYTES = 5 * 1024 * 1024;

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().port().default(3000),
  DB_HOST: Joi.string().default('localhost'),
  DB_PORT: Joi.number().default(5432),
  DB_USERNAME: Joi.string().required(),
  DB_PASSWORD: Joi.string().required(),
  DB_NAME: Joi.string().required(),
  JWT_SECRET: Joi.string().required(),
  JWT_REFRESH_SECRET: Joi.string().required(),
  JWT_ACCESS_EXPIRATION: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRATION: Joi.string().default('7d'),
  CONFIRMATION_TOKEN_EXPIRATION_HOURS: Joi.number().default(1),
  PASSWORD_RESET_TOKEN_EXPIRATION_HOURS: Joi.number().default(1),
  APP_URL: Joi.string().uri().default('http://localhost:3000'),
  MAIL_HOST: Joi.string().default('mailpit'),
  MAIL_PORT: Joi.number().default(1025),
  MAIL_FROM: Joi.string().default('"StreamTube" <noreply@streamtube.com>'),
  SWAGGER_ENABLED: Joi.string().valid('true', 'false').default('false'),
  S3_ENDPOINT: Joi.string().uri().default('http://minio:9000'),
  S3_PUBLIC_ENDPOINT: Joi.string().uri().default('http://localhost:9000'),
  S3_REGION: Joi.string().default('us-east-1'),
  S3_ACCESS_KEY_ID: Joi.string().default('streamtube'),
  S3_SECRET_ACCESS_KEY: Joi.string().default('streamtube-secret'),
  S3_BUCKET: Joi.string().default('streamtube'),
  S3_FORCE_PATH_STYLE: Joi.string().valid('true', 'false').default('true'),
  REDIS_HOST: Joi.string().default('redis'),
  REDIS_PORT: Joi.number().port().default(6379),
  QUEUE_PREFIX: Joi.string()
    .pattern(/^[A-Za-z0-9_-]+$/)
    .default('streamtube'),
  VIDEO_MAX_UPLOAD_BYTES: Joi.number()
    .integer()
    .min(1)
    .max(VIDEO_CONFIG_DEFAULTS.MAX_UPLOAD_BYTES)
    .default(VIDEO_CONFIG_DEFAULTS.MAX_UPLOAD_BYTES),
  VIDEO_UPLOAD_PART_SIZE_BYTES: Joi.number()
    .integer()
    .min(S3_MIN_PART_SIZE_BYTES)
    .default(VIDEO_CONFIG_DEFAULTS.UPLOAD_PART_SIZE_BYTES),
  VIDEO_UPLOAD_URL_TTL_SECONDS: Joi.number()
    .integer()
    .min(60)
    .default(VIDEO_CONFIG_DEFAULTS.UPLOAD_URL_TTL_SECONDS),
  VIDEO_PLAYBACK_URL_TTL_SECONDS: Joi.number()
    .integer()
    .min(60)
    .default(VIDEO_CONFIG_DEFAULTS.PLAYBACK_URL_TTL_SECONDS),
  VIDEO_PROCESSING_ATTEMPTS: Joi.number()
    .integer()
    .min(1)
    .default(VIDEO_CONFIG_DEFAULTS.PROCESSING_ATTEMPTS),
});
