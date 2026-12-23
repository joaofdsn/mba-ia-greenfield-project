import { DiscoveryModule, DiscoveryService } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { VideoProcessingProcessor } from '../videos/processing/video-processing.processor';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  it('should compile the queue consumer without any HTTP controller', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule, DiscoveryModule],
    }).compile();

    expect(module.get(VideoProcessingProcessor)).toBeInstanceOf(
      VideoProcessingProcessor,
    );
    expect(module.get(DiscoveryService).getControllers()).toHaveLength(0);
    // compile() does not run lifecycle hooks: no BullMQ worker is started
    await module.close();
  });
});
