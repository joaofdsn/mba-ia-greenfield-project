import { Test } from '@nestjs/testing';
import {
  createAudioOnlyFixture,
  createNonMediaFixture,
  createVideoFixture,
  type MediaFixture,
} from '../../test/video-fixtures';
import { FfmpegRunner } from './ffmpeg-runner';
import {
  MediaNotDecodableError,
  MediaProbeService,
} from './media-probe.service';

describe('MediaProbeService (integration)', () => {
  let service: MediaProbeService;
  const fixtures: MediaFixture[] = [];

  const fixture = (created: MediaFixture): MediaFixture => {
    fixtures.push(created);
    return created;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [FfmpegRunner, MediaProbeService],
    }).compile();
    service = module.get(MediaProbeService);
  });

  afterAll(() => {
    fixtures.forEach((f) => f.remove());
  });

  it('should probe an mp4 for duration, codecs and resolution', async () => {
    const { path } = fixture(
      createVideoFixture({ durationSeconds: 4, width: 640, height: 360 }),
    );

    const result = await service.probe(path);

    expect(result.hasVideoStream).toBe(true);
    expect(result.durationSeconds).toBeGreaterThanOrEqual(3.9);
    expect(result.durationSeconds).toBeLessThanOrEqual(4.1);
    expect(result.metadata.video).toEqual({
      codec: 'h264',
      width: 640,
      height: 360,
      frameRate: 25,
    });
    expect(result.metadata.audio?.codec).toBe('aac');
    expect(result.metadata.container).toContain('mp4');
  });

  it('should probe a webm', async () => {
    const { path } = fixture(
      createVideoFixture({ durationSeconds: 2, format: 'webm' }),
    );

    const result = await service.probe(path);

    expect(result.metadata.video?.codec).toBe('vp8');
    expect(result.metadata.container).toContain('webm');
  });

  it('should report no video stream for audio-only media', async () => {
    const { path } = fixture(createAudioOnlyFixture());

    const result = await service.probe(path);

    expect(result.hasVideoStream).toBe(false);
  });

  it('should reject bytes that are not media as not decodable', async () => {
    const { path } = fixture(createNonMediaFixture());

    await expect(service.probe(path)).rejects.toBeInstanceOf(
      MediaNotDecodableError,
    );
  });
});
