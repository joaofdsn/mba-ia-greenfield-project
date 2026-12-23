import { spawn } from 'node:child_process';
import { Injectable } from '@nestjs/common';

export interface BinaryRunResult {
  stdout: Buffer;
  stderr: string;
}

export interface BinaryRunOptions {
  timeoutMs: number;
}

/** Characters of stderr kept in error messages (FFmpeg is verbose). */
const STDERR_TAIL_LENGTH = 1000;

export class BinaryRunError extends Error {
  constructor(
    public readonly binary: string,
    public readonly exitCode: number | null,
    public readonly stderr: string,
    reason: string,
  ) {
    const tail = stderr.trim().slice(-STDERR_TAIL_LENGTH);
    super(`${binary} ${reason}${tail ? `: ${tail}` : ''}`);
    this.name = BinaryRunError.name;
  }
}

/**
 * Runs a CLI binary (ffprobe/ffmpeg) without a shell — arguments are passed as
 * an array, so user-controlled values are never interpreted. Collects stdout
 * as raw bytes (e.g. a JPEG on `pipe:1`) and fails on timeout or exit code ≠ 0.
 */
@Injectable()
export class FfmpegRunner {
  async run(
    binary: string,
    args: string[],
    options: BinaryRunOptions,
  ): Promise<BinaryRunResult> {
    return new Promise<BinaryRunResult>((resolve, reject) => {
      const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, options.timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(
          new BinaryRunError(
            binary,
            null,
            '',
            `failed to start: ${err.message}`,
          ),
        );
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const stderrText = Buffer.concat(stderr).toString('utf8');
        if (timedOut) {
          reject(
            new BinaryRunError(
              binary,
              code,
              stderrText,
              `timed out after ${options.timeoutMs} ms`,
            ),
          );
        } else if (code !== 0) {
          reject(
            new BinaryRunError(
              binary,
              code,
              stderrText,
              `exited with code ${code}`,
            ),
          );
        } else {
          resolve({ stdout: Buffer.concat(stdout), stderr: stderrText });
        }
      });
    });
  }
}
