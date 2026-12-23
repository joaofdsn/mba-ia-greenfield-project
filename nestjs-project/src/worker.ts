import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker/worker.module';

/**
 * Video worker entry point: a Nest application context (no HTTP server) that
 * consumes the `video-processing` queue. Runs in its own container.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // Closes the BullMQ worker (finishing the running job) on SIGTERM/SIGINT.
  app.enableShutdownHooks();
  Logger.log('Video worker started', 'Worker');
}
void bootstrap();
