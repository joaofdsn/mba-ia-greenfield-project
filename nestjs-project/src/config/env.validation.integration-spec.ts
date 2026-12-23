import { envValidationSchema } from './env.validation';

const requiredEnv = {
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
};

const validate = (env: Record<string, string>) =>
  envValidationSchema.validate(
    { ...requiredEnv, ...env },
    { allowUnknown: true, abortEarly: false },
  );

describe('envValidationSchema — SWAGGER_ENABLED', () => {
  it('should reject SWAGGER_ENABLED with an invalid value', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'invalid' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('SWAGGER_ENABLED');
  });

  it('should accept SWAGGER_ENABLED=true', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'true' });
    expect(error).toBeUndefined();
  });

  it('should accept SWAGGER_ENABLED=false', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'false' });
    expect(error).toBeUndefined();
  });

  it('should apply default false when SWAGGER_ENABLED is not set', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value.SWAGGER_ENABLED).toBe('false');
  });
});

describe('envValidationSchema — storage, queue and video limits', () => {
  const MIB = 1024 * 1024;
  const GIB = 1024 * MIB;

  it('should apply the documented defaults when no new key is set', () => {
    const { value, error } = validate({});

    expect(error).toBeUndefined();
    expect(value).toMatchObject({
      S3_ENDPOINT: 'http://minio:9000',
      S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
      S3_BUCKET: 'streamtube',
      S3_FORCE_PATH_STYLE: 'true',
      REDIS_HOST: 'redis',
      REDIS_PORT: 6379,
      QUEUE_PREFIX: 'streamtube',
      VIDEO_MAX_UPLOAD_BYTES: 10 * GIB,
      VIDEO_UPLOAD_PART_SIZE_BYTES: 64 * MIB,
      VIDEO_UPLOAD_URL_TTL_SECONDS: 3600,
      VIDEO_PLAYBACK_URL_TTL_SECONDS: 900,
      VIDEO_PROCESSING_ATTEMPTS: 3,
    });
  });

  it('should reject a part size below the S3 minimum of 5 MiB', () => {
    const { error } = validate({
      VIDEO_UPLOAD_PART_SIZE_BYTES: String(5 * MIB - 1),
    });

    expect(error).toBeDefined();
    expect(error!.message).toContain('VIDEO_UPLOAD_PART_SIZE_BYTES');
  });

  it('should accept a part size of exactly 5 MiB', () => {
    const { error } = validate({
      VIDEO_UPLOAD_PART_SIZE_BYTES: String(5 * MIB),
    });

    expect(error).toBeUndefined();
  });

  it('should reject a max upload size above 10 GiB', () => {
    const { error } = validate({
      VIDEO_MAX_UPLOAD_BYTES: String(10 * GIB + 1),
    });

    expect(error).toBeDefined();
    expect(error!.message).toContain('VIDEO_MAX_UPLOAD_BYTES');
  });

  it('should reject a non-URI storage endpoint', () => {
    const { error } = validate({ S3_PUBLIC_ENDPOINT: 'not a url' });

    expect(error).toBeDefined();
    expect(error!.message).toContain('S3_PUBLIC_ENDPOINT');
  });

  it('should reject zero processing attempts', () => {
    const { error } = validate({ VIDEO_PROCESSING_ATTEMPTS: '0' });

    expect(error).toBeDefined();
    expect(error!.message).toContain('VIDEO_PROCESSING_ATTEMPTS');
  });
});
