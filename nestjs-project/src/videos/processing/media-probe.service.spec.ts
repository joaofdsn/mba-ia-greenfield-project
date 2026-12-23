import { normalizeProbeOutput } from './media-probe.service';

describe('normalizeProbeOutput', () => {
  it('should extract duration and video/audio metadata', () => {
    const result = normalizeProbeOutput({
      format: {
        format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
        duration: '4.010000',
        size: '123456',
        bit_rate: '246000',
      },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 640,
          height: 360,
          avg_frame_rate: '25/1',
        },
        {
          codec_type: 'audio',
          codec_name: 'aac',
          sample_rate: '44100',
          channels: 1,
        },
      ],
    });

    expect(result).toEqual({
      durationSeconds: 4.01,
      hasVideoStream: true,
      metadata: {
        container: 'mov,mp4,m4a,3gp,3g2,mj2',
        sizeBytes: 123456,
        bitRate: 246000,
        video: { codec: 'h264', width: 640, height: 360, frameRate: 25 },
        audio: { codec: 'aac', sampleRate: 44100, channels: 1 },
      },
    });
  });

  it('should report no video stream for audio-only input', () => {
    const result = normalizeProbeOutput({
      format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '2.0' },
      streams: [{ codec_type: 'audio', codec_name: 'aac' }],
    });

    expect(result.hasVideoStream).toBe(false);
    expect(result.metadata.video).toBeNull();
  });

  it('should not count embedded cover art as a video stream', () => {
    const result = normalizeProbeOutput({
      streams: [
        { codec_type: 'audio', codec_name: 'mp3' },
        {
          codec_type: 'video',
          codec_name: 'mjpeg',
          disposition: { attached_pic: 1 },
        },
      ],
    });

    expect(result.hasVideoStream).toBe(false);
  });

  it('should leave unknown values null', () => {
    const result = normalizeProbeOutput({
      streams: [{ codec_type: 'video', avg_frame_rate: '0/0' }],
    });

    expect(result.durationSeconds).toBeNull();
    expect(result.metadata).toEqual({
      container: null,
      sizeBytes: null,
      bitRate: null,
      video: { codec: null, width: null, height: null, frameRate: null },
      audio: null,
    });
  });

  it('should fall back to r_frame_rate and round fractional rates', () => {
    const result = normalizeProbeOutput({
      streams: [
        {
          codec_type: 'video',
          avg_frame_rate: '0/0',
          r_frame_rate: '30000/1001',
        },
      ],
    });

    expect(result.metadata.video?.frameRate).toBe(29.97);
  });

  it('should treat a zero duration as unknown', () => {
    expect(
      normalizeProbeOutput({ format: { duration: '0.000000' } })
        .durationSeconds,
    ).toBeNull();
  });
});
