export const MEDIA_TOOLS = {
  FFPROBE: 'ffprobe',
  FFMPEG: 'ffmpeg',
  PROBE_TIMEOUT_MS: 60_000,
  THUMBNAIL_TIMEOUT_MS: 120_000,
} as const;

export const THUMBNAIL = {
  WIDTH: 1280,
  /** Frame taken at this fraction of the duration. */
  POSITION_RATIO: 0.1,
} as const;

/** Lifetime of the internal presigned GET handed to FFmpeg as input. */
export const PROCESSING_INPUT_URL_TTL_SECONDS = 3600;
