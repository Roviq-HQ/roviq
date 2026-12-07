import type { HelpSources } from '@roviq/ui';
import type { studentRollNumberHelp } from './student-roll-number.help';

export const studentRollNumberHelpSources = {
  rollNumber: [
    'libs/shared/common-types/src/lib/enums/user-profile.ts#ROLL_NUMBER_PATTERN',
    'apps/api-gateway/src/institute/student/student-academic.service.ts#parseRollNumber',
    'apps/api-gateway/src/institute/student/repositories/roll-number.ts#nextRollNumber',
    'apps/api-gateway/src/institute/student/repositories/student-academic.drizzle-repository.ts#StudentAcademicDrizzleRepository.rollNumberInNewSection',
  ],
} satisfies HelpSources<typeof studentRollNumberHelp>;
