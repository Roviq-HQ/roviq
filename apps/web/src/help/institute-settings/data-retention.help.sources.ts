import type { HelpSources } from '@roviq/ui';
import type { dataRetentionHelp } from './data-retention.help';

const ROWS = 'apps/api-gateway/src/institute/data-erasure/retention-rows.ts';
const RULES = 'libs/shared/common-types/src/lib/data-retention.ts';

export const dataRetentionHelpSources = {
  closedEnquiryMonths: [`${ROWS}`, `${RULES}`],
  nonAdmittedApplicationDays: [`${ROWS}`, `${RULES}`],
} satisfies HelpSources<typeof dataRetentionHelp>;
