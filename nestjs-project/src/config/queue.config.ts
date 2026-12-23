import { registerAs } from '@nestjs/config';

export default registerAs('queue', () => ({
  host: process.env.REDIS_HOST || 'redis',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  /** Redis key namespace of every queue; tests use their own to stay isolated. */
  prefix: process.env.QUEUE_PREFIX || 'streamtube',
}));
