import { BinaryRunError, FfmpegRunner } from './ffmpeg-runner';

describe('FfmpegRunner (integration)', () => {
  const runner = new FfmpegRunner();

  it('should return stdout as raw bytes on success', async () => {
    const { stdout } = await runner.run('ffprobe', ['-version'], {
      timeoutMs: 10_000,
    });

    expect(stdout.toString('utf8')).toMatch(/^ffprobe version/);
  });

  it('should reject with the tail of stderr when the exit code is not 0', async () => {
    const promise = runner.run('ffprobe', ['-v', 'error', '/no/such/file'], {
      timeoutMs: 10_000,
    });

    await expect(promise).rejects.toBeInstanceOf(BinaryRunError);
    await expect(promise).rejects.toThrow(
      /ffprobe exited with code 1: .*No such file or directory/,
    );
  });

  it('should kill the process and reject on timeout', async () => {
    await expect(
      runner.run('sleep', ['5'], { timeoutMs: 200 }),
    ).rejects.toThrow('sleep timed out after 200 ms');
  });

  it('should reject when the binary does not exist', async () => {
    await expect(
      runner.run('definitely-not-a-binary', [], { timeoutMs: 1000 }),
    ).rejects.toThrow(/failed to start/);
  });
});
