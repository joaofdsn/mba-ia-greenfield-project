/** MIME allowlist checked at upload initiation; ffprobe is the real gate. */
export const ALLOWED_VIDEO_CONTENT_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
] as const;

export type AllowedVideoContentType =
  (typeof ALLOWED_VIDEO_CONTENT_TYPES)[number];

export const VIDEO_SLUG = {
  LENGTH: 11,
  ALPHABET: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  PATTERN: /^[0-9A-Za-z]{11}$/,
  /** Inserts retried on a slug collision before giving up. */
  MAX_INSERT_ATTEMPTS: 5,
} as const;

export const VIDEO_TITLE_MAX_LENGTH = 100;
export const VIDEO_FAILURE_REASON_MAX_LENGTH = 500;

export const VIDEO_STORAGE_KEYS = {
  original: (videoId: string): string => `videos/${videoId}/original`,
  thumbnail: (videoId: string): string => `thumbnails/${videoId}.jpg`,
} as const;

export const THUMBNAIL_CONTENT_TYPE = 'image/jpeg';

/** BullMQ queue shared by the API (producer) and the worker (consumer). */
export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const PROCESS_VIDEO_JOB = 'process-video';

/** Payload of the `process-video` job — the API ↔ worker contract. */
export interface ProcessVideoJobData {
  videoId: string;
}

export const VIDEO_PROCESSING_JOB_OPTIONS = {
  BACKOFF_DELAY_MS: 5000,
  KEEP_FAILED_JOBS: 100,
} as const;
