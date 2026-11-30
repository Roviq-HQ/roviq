import type { HelpSources } from '@roviq/ui';
import type { studentIdentifierHelp } from './student-identifier.help';

export const studentIdentifierHelpSources = {
  number: [
    'apps/api-gateway/src/institute/student/student-identifier.service.ts',
    'apps/api-gateway/src/institute/student/student-identifier.resolver.ts',
    'libs/shared/common-types/src/lib/identity-numbers.ts',
  ],
} satisfies HelpSources<typeof studentIdentifierHelp>;
