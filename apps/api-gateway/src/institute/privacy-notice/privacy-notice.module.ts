import { Module } from '@nestjs/common';
import { PrivacyNoticeResolver } from './privacy-notice.resolver.ts';
import { PrivacyNoticeService } from './privacy-notice.service.ts';
import { PrivacyNoticeRepositoryModule } from './repositories/privacy-notice-repository.module.ts';

@Module({
  imports: [PrivacyNoticeRepositoryModule],
  providers: [PrivacyNoticeService, PrivacyNoticeResolver],
})
export class PrivacyNoticeModule {}
