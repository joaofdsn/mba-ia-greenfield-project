import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface MediaFixture {
  path: string;
  buffer: Buffer;
  remove: () => void;
}

export interface VideoFixtureOptions {
  durationSeconds?: number;
  width?: number;
  height?: number;
  format?: 'mp4' | 'webm';
}

const ENCODERS = {
  mp4: ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'],
  webm: ['-c:v', 'libvpx', '-deadline', 'realtime', '-c:a', 'libopus'],
} as const;

function generate(extension: string, args: string[]): MediaFixture {
  const path = join(
    tmpdir(),
    `streamtube-fixture-${randomUUID()}.${extension}`,
  );
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, path]);
  return {
    path,
    buffer: readFileSync(path),
    remove: () => rmSync(path, { force: true }),
  };
}

/**
 * Short synthetic video (FFmpeg `testsrc` pattern + a sine tone) — generated
 * on demand so no binary fixture is versioned.
 */
export function createVideoFixture(
  options: VideoFixtureOptions = {},
): MediaFixture {
  const {
    durationSeconds = 4,
    width = 640,
    height = 360,
    format = 'mp4',
  } = options;
  return generate(format, [
    '-f',
    'lavfi',
    '-i',
    `testsrc=duration=${durationSeconds}:size=${width}x${height}:rate=25`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${durationSeconds}`,
    ...ENCODERS[format],
    '-shortest',
  ]);
}

/** Valid media without any video stream (audio only). */
export function createAudioOnlyFixture(durationSeconds = 2): MediaFixture {
  return generate('m4a', [
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${durationSeconds}`,
    '-c:a',
    'aac',
  ]);
}

/** Bytes that are not media at all (e.g. a document renamed to .mp4). */
export function createNonMediaFixture(sizeBytes = 64 * 1024): MediaFixture {
  const path = join(tmpdir(), `streamtube-fixture-${randomUUID()}.mp4`);
  const buffer = Buffer.concat([
    Buffer.from('%PDF-1.7\n'),
    randomBytes(sizeBytes),
  ]);
  writeFileSync(path, buffer);
  return { path, buffer, remove: () => rmSync(path, { force: true }) };
}
