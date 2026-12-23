import { execFileSync } from 'node:child_process';
import { Test } from '@nestjs/testing';
import {
  createVideoFixture,
  type MediaFixture,
} from '../../test/video-fixtures';
import { FfmpegRunner } from './ffmpeg-runner';
import { ThumbnailService } from './thumbnail.service';

function imageSize(jpeg: Buffer): { width: number; height: number } {
  const out = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-print_format',
      'json',
      'pipe:0',
    ],
    { input: jpeg },
  );
  const { streams } = JSON.parse(out.toString('utf8')) as {
    streams: { width: number; height: number }[];
  };
  return streams[0];
}

describe('ThumbnailService (integration)', () => {
  let service: ThumbnailService;
  let video: MediaFixture;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [FfmpegRunner, ThumbnailService],
    }).compile();
    service = module.get(ThumbnailService);
    video = createVideoFixture({ durationSeconds: 4, width: 640, height: 360 });
  });

  afterAll(() => {
    video.remove();
  });

  it('should extract a 1280 px wide JPEG keeping the aspect ratio', async () => {
    const jpeg = await service.extractFrame(video.path, 0.4);

    expect(jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(imageSize(jpeg)).toEqual({ width: 1280, height: 720 });
  });

  it('should fail when the input cannot be read', async () => {
    await expect(service.extractFrame('/no/such/video.mp4', 0)).rejects.toThrow(
      /ffmpeg exited with code/,
    );
  });
});
