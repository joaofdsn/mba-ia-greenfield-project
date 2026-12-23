import { Injectable } from '@nestjs/common';
import { FfmpegRunner } from './ffmpeg-runner';
import { MEDIA_TOOLS, THUMBNAIL } from './processing.constants';

/**
 * Where to grab the thumbnail frame: 10% into the video, never past the last
 * full second (so short clips still have a frame there), `0` when unknown.
 */
export function thumbnailTimestamp(durationSeconds: number | null): number {
  if (durationSeconds === null || durationSeconds <= 0) return 0;
  const lastValidSecond = Math.max(durationSeconds - 1, 0);
  const seconds = Math.min(
    durationSeconds * THUMBNAIL.POSITION_RATIO,
    lastValidSecond,
  );
  return Math.round(seconds * 1000) / 1000;
}

/** Extracts one frame of a media input as an in-memory JPEG. */
@Injectable()
export class ThumbnailService {
  constructor(private readonly runner: FfmpegRunner) {}

  async extractFrame(input: string, atSeconds: number): Promise<Buffer> {
    const { stdout } = await this.runner.run(
      MEDIA_TOOLS.FFMPEG,
      [
        '-v',
        'error',
        // -ss before -i: fast input seek to the closest seek point
        '-ss',
        String(atSeconds),
        '-i',
        input,
        '-frames:v',
        '1',
        '-vf',
        `scale=${THUMBNAIL.WIDTH}:-2`,
        '-f',
        'image2',
        '-c:v',
        'mjpeg',
        'pipe:1',
      ],
      { timeoutMs: MEDIA_TOOLS.THUMBNAIL_TIMEOUT_MS },
    );
    if (stdout.length === 0) {
      throw new Error(`ffmpeg produced no frame at ${atSeconds}s`);
    }
    return stdout;
  }
}
