import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { VideoStatus } from '../enums/video-status.enum';
import { Video, type VideoMetadata } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const TEN_GIB = 10 * 1024 * 1024 * 1024;

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;
  let counter = 0;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: `video_owner_${++counter}@example.com`,
      password: 'hashed',
    });
    channel = await dataSource.getRepository(Channel).save({
      name: 'owner',
      nickname: `owner${counter}`,
      user_id: user.id,
    });
  });

  function buildVideo(overrides: Partial<Video> = {}): Video {
    const id = randomUUID();
    return videoRepository.create({
      id,
      channel_id: channel.id,
      slug: randomUUID().replace(/-/g, '').slice(0, 11),
      title: 'aula',
      original_file_name: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
      video_key: `videos/${id}/original`,
      ...overrides,
    });
  }

  it('should default status to draft when none is given', async () => {
    const saved = await videoRepository.save(buildVideo());

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.status).toBe(VideoStatus.DRAFT);
  });

  it('should reject two videos with the same slug', async () => {
    await videoRepository.save(buildVideo({ slug: 'AbCdEfGhIjK' }));

    await expect(
      videoRepository.save(buildVideo({ slug: 'AbCdEfGhIjK' })),
    ).rejects.toThrow(/duplicate key/);
  });

  it('should delete the videos of a channel when the channel is deleted', async () => {
    const saved = await videoRepository.save(buildVideo());

    await dataSource.query('DELETE FROM "channels" WHERE id = $1', [
      channel.id,
    ]);

    expect(await videoRepository.findOneBy({ id: saved.id })).toBeNull();
  });

  it('should reject a video whose channel does not exist', async () => {
    await expect(
      videoRepository.save(buildVideo({ channel_id: randomUUID() })),
    ).rejects.toThrow(/foreign key/);
  });

  it('should read bigint size_bytes and numeric duration_seconds back as numbers', async () => {
    const saved = await videoRepository.save(
      buildVideo({ size_bytes: TEN_GIB, duration_seconds: 4.04 }),
    );

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.size_bytes).toBe(TEN_GIB);
    expect(found.duration_seconds).toBe(4.04);
  });

  it('should keep nullable processing columns null on a draft', async () => {
    const saved = await videoRepository.save(buildVideo());

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found).toMatchObject({
      upload_id: null,
      thumbnail_key: null,
      duration_seconds: null,
      metadata: null,
      failure_reason: null,
    });
  });

  it('should round-trip metadata as jsonb', async () => {
    const metadata: VideoMetadata = {
      container: 'mov,mp4,m4a,3gp,3g2,mj2',
      sizeBytes: 1024,
      bitRate: 512000,
      video: { codec: 'h264', width: 640, height: 360, frameRate: 25 },
      audio: null,
    };
    const saved = await videoRepository.save(buildVideo({ metadata }));

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.metadata).toEqual(metadata);
  });
});
