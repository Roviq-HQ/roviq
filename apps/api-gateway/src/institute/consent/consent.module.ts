import { Module } from '@nestjs/common';
import { ConsentResolver } from './consent.resolver.ts';
import { ConsentService } from './consent.service.ts';
import { ConsentRepositoryModule } from './repositories/consent-repository.module.ts';

@Module({
  imports: [ConsentRepositoryModule],
  providers: [ConsentService, ConsentResolver],
  exports: [ConsentService],
})
export class ConsentModule {}
