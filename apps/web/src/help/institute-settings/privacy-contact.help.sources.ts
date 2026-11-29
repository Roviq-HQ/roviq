import type { HelpSources } from '@roviq/ui';
import type { privacyContactHelp } from './privacy-contact.help';

export const privacyContactHelpSources = {
  name: [
    'apps/web/src/app/[locale]/institute/(dashboard)/settings/privacy/contact-card.tsx#ContactCard',
    'apps/api-gateway/src/institute/privacy/privacy-contact.resolver.ts',
    'apps/api-gateway/src/institute/privacy/grievance.resolver.ts#GrievanceResolver.resolveGrievance',
  ],
} satisfies HelpSources<typeof privacyContactHelp>;
