import { Module } from '@nestjs/common';
import { FileDrizzleRepository } from './file.drizzle-repository.ts';
import { FileRepository } from './file.repository.ts';
import { ProfilePhotoDrizzleRepository } from './profile-photo.drizzle-repository.ts';
import { ProfilePhotoRepository } from './profile-photo.repository.ts';

@Module({
  providers: [
    { provide: FileRepository, useClass: FileDrizzleRepository },
    { provide: ProfilePhotoRepository, useClass: ProfilePhotoDrizzleRepository },
  ],
  exports: [FileRepository, ProfilePhotoRepository],
})
export class FileRepositoryModule {}
