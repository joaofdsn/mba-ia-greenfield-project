import { Injectable } from '@nestjs/common';
import type { VideoMetadata } from '../entities/video.entity';
import { BinaryRunError, FfmpegRunner } from './ffmpeg-runner';
import { MEDIA_TOOLS } from './processing.constants';

/** Subset of `ffprobe -print_format json -show_format -show_streams`. */
export interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  disposition?: { attached_pic?: number };
}

export interface FfprobeFormat {
  format_name?: string;
  duration?: string;
  size?: string;
  bit_rate?: string;
}

export interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: FfprobeFormat;
}

export interface ProbeResult {
  durationSeconds: number | null;
  hasVideoStream: boolean;
  metadata: VideoMetadata;
}

/** The input could be read but is not decodable media (e.g. a PDF). */
export class MediaNotDecodableError extends Error {
  constructor(detail: string) {
    super(`Input is not decodable media: ${detail}`);
    this.name = MediaNotDecodableError.name;
  }
}

/** ffprobe's message for inputs that are not a known media container. */
const NOT_DECODABLE_MARKER = 'Invalid data found when processing input';

function toNumber(value: string | number | undefined): number | null {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** `"30000/1001"` → 29.97; `"0/0"` or garbage → null. */
function parseFrameRate(rate: string | undefined): number | null {
  if (!rate) return null;
  const [num, den] = rate.split('/').map(Number);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
  const fps = num / den;
  return fps > 0 ? Math.round(fps * 1000) / 1000 : null;
}

function isRealVideoStream(stream: FfprobeStream): boolean {
  // Cover art in audio files is reported as a one-frame "video" stream.
  return (
    stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1
  );
}

/** Normalizes raw ffprobe JSON into the fields persisted on the video. */
export function normalizeProbeOutput(output: FfprobeOutput): ProbeResult {
  const streams = output.streams ?? [];
  const format = output.format ?? {};
  const video = streams.find(isRealVideoStream);
  const audio = streams.find((s) => s.codec_type === 'audio');
  const duration = toNumber(format.duration);

  return {
    durationSeconds:
      duration !== null && duration > 0
        ? Math.round(duration * 1000) / 1000
        : null,
    hasVideoStream: video !== undefined,
    metadata: {
      container: format.format_name ?? null,
      sizeBytes: toNumber(format.size),
      bitRate: toNumber(format.bit_rate),
      video: video
        ? {
            codec: video.codec_name ?? null,
            width: video.width ?? null,
            height: video.height ?? null,
            frameRate:
              parseFrameRate(video.avg_frame_rate) ??
              parseFrameRate(video.r_frame_rate),
          }
        : null,
      audio: audio
        ? {
            codec: audio.codec_name ?? null,
            sampleRate: toNumber(audio.sample_rate),
            channels: audio.channels ?? null,
          }
        : null,
    },
  };
}

/** Duration and technical metadata of a media input (file path or URL). */
@Injectable()
export class MediaProbeService {
  constructor(private readonly runner: FfmpegRunner) {}

  async probe(input: string): Promise<ProbeResult> {
    let stdout: Buffer;
    try {
      ({ stdout } = await this.runner.run(
        MEDIA_TOOLS.FFPROBE,
        [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          input,
        ],
        { timeoutMs: MEDIA_TOOLS.PROBE_TIMEOUT_MS },
      ));
    } catch (err) {
      if (
        err instanceof BinaryRunError &&
        err.stderr.includes(NOT_DECODABLE_MARKER)
      ) {
        throw new MediaNotDecodableError(NOT_DECODABLE_MARKER);
      }
      throw err;
    }
    return normalizeProbeOutput(
      JSON.parse(stdout.toString('utf8')) as FfprobeOutput,
    );
  }
}
