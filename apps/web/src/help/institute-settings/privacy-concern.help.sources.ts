import type { HelpSources } from '@roviq/ui';
import type { privacyConcernHelp } from './privacy-concern.help';

export const privacyConcernHelpSources = {
  category: [
    'apps/web/src/app/[locale]/institute/(dashboard)/settings/privacy/raise-concern-form.tsx#RaiseConcernForm',
    'apps/api-gateway/src/institute/privacy/grievance.service.ts',
    'apps/api-gateway/src/institute/privacy/repositories/grievance.drizzle-repository.ts#GrievanceDrizzleRepository.raise',
    'libs/database/src/schema/tenant/grievances.ts',
  ],
} satisfies HelpSources<typeof privacyConcernHelp>;
