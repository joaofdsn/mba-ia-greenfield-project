import { registerAs } from '@nestjs/config';

export const VIDEO_CONFIG_DEFAULTS = {
  MAX_UPLOAD_BYTES: 10 * 1024 * 1024 * 1024,
  UPLOAD_PART_SIZE_BYTES: 64 * 1024 * 1024,
  UPLOAD_URL_TTL_SECONDS: 3600,
  PLAYBACK_URL_TTL_SECONDS: 900,
  PROCESSING_ATTEMPTS: 3,
} as const;

export default registerAs('videos', () => ({
  maxUploadBytes: Number(
    process.env.VIDEO_MAX_UPLOAD_BYTES ??
      VIDEO_CONFIG_DEFAULTS.MAX_UPLOAD_BYTES,
  ),
  uploadPartSizeBytes: Number(
    process.env.VIDEO_UPLOAD_PART_SIZE_BYTES ??
      VIDEO_CONFIG_DEFAULTS.UPLOAD_PART_SIZE_BYTES,
  ),
  uploadUrlTtlSeconds: Number(
    process.env.VIDEO_UPLOAD_URL_TTL_SECONDS ??
      VIDEO_CONFIG_DEFAULTS.UPLOAD_URL_TTL_SECONDS,
  ),
  playbackUrlTtlSeconds: Number(
    process.env.VIDEO_PLAYBACK_URL_TTL_SECONDS ??
      VIDEO_CONFIG_DEFAULTS.PLAYBACK_URL_TTL_SECONDS,
  ),
  processingAttempts: Number(
    process.env.VIDEO_PROCESSING_ATTEMPTS ??
      VIDEO_CONFIG_DEFAULTS.PROCESSING_ATTEMPTS,
  ),
}));
