import { Module } from '@nestjs/common';
import { FilesModule } from '../../files/files.module.ts';
import { InstituteFileResolver } from './institute-file.resolver.ts';

@Module({
  imports: [FilesModule],
  providers: [InstituteFileResolver],
})
export class InstituteFileModule {}
