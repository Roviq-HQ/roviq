import { Logger, Module } from '@nestjs/common';
import { AuditModule } from '@roviq/audit';
import { DRIZZLE_DB, type DrizzleDB } from '@roviq/database';
import { EntitlementModule } from '@roviq/entitlements';
import { StorageClient } from '@roviq/storage';
import { FileLoaders } from './file.loaders.ts';
import { FileService } from './file.service.ts';
import { FilePurgeRepository } from './file-purge.repository.ts';
import { FileRefResolver } from './file-ref.resolver.ts';
import { FileSweeper } from './file-sweeper.ts';
import { ImageProcessor } from './image/image-processor.ts';
import { SharpImageProcessor } from './image/sharp-image-processor.ts';
import { ProfilePhotoService } from './profile-photo.service.ts';
import { FileRepositoryModule } from './repositories/file-repository.module.ts';
import { fileScannerProvider } from './scan/file-scanner.provider.ts';
import { FileSweeperWorkerService } from './workflows/file-sweeper.worker.ts';

@Module({
  imports: [FileRepositoryModule, AuditModule, EntitlementModule],
  providers: [
    FileService,
    FileLoaders,
    ProfilePhotoService,
    FileRefResolver,
    { provide: ImageProcessor, useClass: SharpImageProcessor },
    fileScannerProvider,
    {
      provide: FilePurgeRepository,
      inject: [DRIZZLE_DB],
      useFactory: (db: DrizzleDB) => new FilePurgeRepository(db, 'workflow:file-sweeper'),
    },
    {
      provide: FileSweeper,
      inject: [FilePurgeRepository, StorageClient],
      useFactory: (repo: FilePurgeRepository, storage: StorageClient) =>
        new FileSweeper(repo, storage, new Logger(FileSweeper.name)),
    },
    FileSweeperWorkerService,
  ],
  exports: [FileService, FileLoaders, ProfilePhotoService],
})
export class FilesModule {}
