import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import databaseConfig from '../config/database.config';
import { envValidationSchema } from '../config/env.validation';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videosConfig from '../config/videos.config';
import { DatabaseModule } from '../database/database.module';
import { QueueRootModule } from '../queue/queue-root.module';
import { UsersModule } from '../users/users.module';
import { VideoProcessingModule } from '../videos/processing/video-processing.module';

/**
 * Root of the video worker process: same code base as the API, but no HTTP
 * layer (no controllers, guards or filters) — only the queue consumer.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig, storageConfig, queueConfig, videosConfig],
      validationSchema: envValidationSchema,
      validationOptions: { allowUnknown: true, abortEarly: false },
    }),
    DatabaseModule,
    // autoLoadEntities only knows entities registered via forFeature: the
    // Video → Channel ↔ User relations need their owning modules loaded too.
    UsersModule,
    QueueRootModule,
    VideoProcessingModule,
  ],
})
export class WorkerModule {}
