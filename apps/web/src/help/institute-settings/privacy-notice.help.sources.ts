import type { HelpSources } from '@roviq/ui';
import type { privacyNoticeHelp } from './privacy-notice.help';

const FORM =
  'apps/web/src/app/[locale]/institute/(dashboard)/settings/privacy/publish-notice-form.tsx#PublishNoticeForm';
const SERVICE = 'apps/api-gateway/src/institute/privacy-notice/privacy-notice.service.ts';

export const privacyNoticeHelpSources = {
  english: [
    FORM,
    SERVICE,
    'libs/shared/common-types/src/lib/privacy-notice.ts',
    'apps/api-gateway/src/institute/consent/repositories/consent.drizzle-repository.ts#ConsentDrizzleRepository.insertGrant',
  ],
  hindi: [
    FORM,
    SERVICE,
    'apps/web/src/app/[locale]/institute/(dashboard)/settings/privacy/privacy-notice-queries.ts#noticeTextFor',
  ],
} satisfies HelpSources<typeof privacyNoticeHelp>;
