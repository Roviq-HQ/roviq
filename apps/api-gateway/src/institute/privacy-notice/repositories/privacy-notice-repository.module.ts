import { Module } from '@nestjs/common';
import { PrivacyNoticeDrizzleRepository } from './privacy-notice.drizzle-repository.ts';
import { PrivacyNoticeRepository } from './privacy-notice.repository.ts';

@Module({
  providers: [{ provide: PrivacyNoticeRepository, useClass: PrivacyNoticeDrizzleRepository }],
  exports: [PrivacyNoticeRepository],
})
export class PrivacyNoticeRepositoryModule {}
