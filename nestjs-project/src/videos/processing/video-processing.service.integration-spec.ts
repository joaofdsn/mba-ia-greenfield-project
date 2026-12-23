import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import { QueueRootModule } from '../../queue/queue-root.module';
import { StorageService } from '../../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import {
  createAudioOnlyFixture,
  createNonMediaFixture,
  createVideoFixture,
  type MediaFixture,
} from '../../test/video-fixtures';
import { User } from '../../users/entities/user.entity';
import { Video } from '../entities/video.entity';
import { VideoStatus } from '../enums/video-status.enum';
import { VideoProcessingModule } from './video-processing.module';
import {
  UnprocessableVideoError,
  VideoProcessingService,
} from './video-processing.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideoProcessingService (integration)', () => {
  let module: TestingModule;
  let service: VideoProcessingService;
  let storage: StorageService;
  let videoRepository: Repository<Video>;
  let dataSource: DataSource;
  let channelId: string;
  let counter = 0;
  const fixtures: MediaFixture[] = [];

  beforeAll(async () => {
    // compile() only: lifecycle hooks (and thus the BullMQ worker) never run.
    module = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        QueueRootModule,
        VideoProcessingModule,
      ],
    }).compile();
    service = module.get(VideoProcessingService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    await storage.ensureBucket();
  });

  afterAll(async () => {
    fixtures.forEach((f) => f.remove());
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: `processing_${++counter}@example.com`,
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'owner',
      nickname: `processing${counter}`,
      user_id: user.id,
    });
    channelId = channel.id;
  });

  async function storedVideo(
    fixture: MediaFixture,
    status = VideoStatus.PROCESSING,
  ): Promise<Video> {
    fixtures.push(fixture);
    const id = randomUUID();
    const videoKey = `videos/${id}/original`;
    await storage.putObject(videoKey, fixture.buffer, 'video/mp4');
    return videoRepository.save(
      videoRepository.create({
        id,
        channel_id: channelId,
        slug: id.replace(/-/g, '').slice(0, 11),
        title: 'clip',
        status,
        original_file_name: 'clip.mp4',
        content_type: 'video/mp4',
        size_bytes: fixture.buffer.length,
        video_key: videoKey,
      }),
    );
  }

  it('should mark a valid mp4 ready with duration, metadata and a stored thumbnail', async () => {
    const video = await storedVideo(
      createVideoFixture({ durationSeconds: 4, width: 640, height: 360 }),
    );

    await expect(service.process(video.id)).resolves.toBe('ready');

    const row = await videoRepository.findOneByOrFail({ id: video.id });
    expect(row.status).toBe(VideoStatus.READY);
    expect(row.duration_seconds).toBeGreaterThanOrEqual(3.9);
    expect(row.duration_seconds).toBeLessThanOrEqual(4.1);
    expect(row.metadata?.video).toMatchObject({
      codec: 'h264',
      width: 640,
      height: 360,
    });
    expect(row.thumbnail_key).toBe(`thumbnails/${video.id}.jpg`);
    expect(await storage.headObjectSize(row.thumbnail_key!)).toBeGreaterThan(0);
  });

  it('should fail unrecoverably for audio-only media and leave the row processing', async () => {
    const video = await storedVideo(createAudioOnlyFixture());

    await expect(service.process(video.id)).rejects.toBeInstanceOf(
      UnprocessableVideoError,
    );
    const row = await videoRepository.findOneByOrFail({ id: video.id });
    expect(row.status).toBe(VideoStatus.PROCESSING);
  });

  it('should fail unrecoverably for bytes that are not media', async () => {
    const video = await storedVideo(createNonMediaFixture());

    await expect(service.process(video.id)).rejects.toBeInstanceOf(
      UnprocessableVideoError,
    );
  });

  it('should leave a ready video untouched when its job is delivered again', async () => {
    const video = await storedVideo(createVideoFixture({ durationSeconds: 2 }));
    await service.process(video.id);
    const before = await videoRepository.findOneByOrFail({ id: video.id });

    await expect(service.process(video.id)).resolves.toBe('skipped');

    const after = await videoRepository.findOneByOrFail({ id: video.id });
    expect(after.updated_at).toEqual(before.updated_at);
    expect(after.status).toBe(VideoStatus.READY);
  });

  it('should mark a processing video failed with its reason', async () => {
    const video = await storedVideo(createNonMediaFixture());

    await service.markFailed(video.id, 'No decodable video stream found');

    const row = await videoRepository.findOneByOrFail({ id: video.id });
    expect(row.status).toBe(VideoStatus.FAILED);
    expect(row.failure_reason).toBe('No decodable video stream found');
  });

  it('should not mark failed a video that already became ready', async () => {
    const video = await storedVideo(
      createVideoFixture({ durationSeconds: 2 }),
      VideoStatus.READY,
    );

    await service.markFailed(video.id, 'late failure');

    const row = await videoRepository.findOneByOrFail({ id: video.id });
    expect(row.status).toBe(VideoStatus.READY);
    expect(row.failure_reason).toBeNull();
  });
});
