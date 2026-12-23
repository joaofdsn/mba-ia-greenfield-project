import { Test } from '@nestjs/testing';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

describe('StorageModule', () => {
  it('should compile and resolve StorageService with both S3 clients from the storage config', async () => {
    const module = await Test.createTestingModule({
      imports: [StorageModule],
    }).compile();

    expect(module.get(StorageService)).toBeInstanceOf(StorageService);
    // compile() does not run lifecycle hooks, so no storage I/O happens here
    await module.close();
  });
});
