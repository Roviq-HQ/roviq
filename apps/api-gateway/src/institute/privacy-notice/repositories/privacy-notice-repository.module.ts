import { Module } from '@nestjs/common';
import { PrivacyNoticeDrizzleRepository } from './privacy-notice.drizzle-repository';
import { PrivacyNoticeRepository } from './privacy-notice.repository';

@Module({
  providers: [{ provide: PrivacyNoticeRepository, useClass: PrivacyNoticeDrizzleRepository }],
  exports: [PrivacyNoticeRepository],
})
export class PrivacyNoticeRepositoryModule {}
