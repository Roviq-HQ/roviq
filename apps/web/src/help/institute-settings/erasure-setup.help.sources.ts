import type { HelpSources } from '@roviq/ui';
import type { erasureSetupHelp } from './erasure-setup.help';

const RULES = 'libs/shared/common-types/src/lib/privacy/erasure-catalog.ts';
const APPROVAL =
  'apps/api-gateway/src/institute/data-erasure/repositories/erasure-request.drizzle-repository.ts#ErasureRequestDrizzleRepository.approve';

export const erasureSetupHelpSources = {
  columns: [`${RULES}`, `${APPROVAL}`],
} satisfies HelpSources<typeof erasureSetupHelp>;
