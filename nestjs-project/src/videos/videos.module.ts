import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChannelsModule } from '../channels/channels.module';
import videosConfig from '../config/videos.config';
import { StorageModule } from '../storage/storage.module';
import { Video } from './entities/video.entity';
import { VideoProcessingQueueModule } from './processing/video-processing-queue.module';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    ConfigModule.forFeature(videosConfig),
    StorageModule,
    ChannelsModule,
    VideoProcessingQueueModule,
  ],
  controllers: [VideosController],
  providers: [VideosService],
})
export class VideosModule {}
