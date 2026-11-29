import { Module } from '@nestjs/common';
import { PrivacyNoticeResolver } from './privacy-notice.resolver';
import { PrivacyNoticeService } from './privacy-notice.service';
import { PrivacyNoticeRepositoryModule } from './repositories/privacy-notice-repository.module';

@Module({
  imports: [PrivacyNoticeRepositoryModule],
  providers: [PrivacyNoticeService, PrivacyNoticeResolver],
})
export class PrivacyNoticeModule {}
