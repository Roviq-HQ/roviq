import { Module } from '@nestjs/common';
import { FilesModule } from '../../files/files.module.ts';
import { ProfilePhotoResolver } from './profile-photo.resolver.ts';
import { ProfilePhotoTargetRepository } from './profile-photo-target.repository.ts';

@Module({
  imports: [FilesModule],
  providers: [ProfilePhotoResolver, ProfilePhotoTargetRepository],
})
export class ProfilePhotoModule {}
