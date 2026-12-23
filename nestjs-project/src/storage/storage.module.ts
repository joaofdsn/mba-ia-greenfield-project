import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { storageClientProviders } from './storage.providers';
import { StorageService } from './storage.service';

@Module({
  imports: [ConfigModule.forFeature(storageConfig)],
  providers: [...storageClientProviders, StorageService],
  exports: [StorageService],
})
export class StorageModule {}
