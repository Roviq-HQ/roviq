import type { DrizzleDB } from '../../providers.ts';
import { mkAdminCtx, withAdmin } from '../../tenant-db.ts';
import { seedAdmissionSequences } from '../admission-sequences.ts';
import { seedDemo } from '../demo/index.ts';
import { SEED_ADMISSION_NUMBER_CONFIG, SEED_ADMISSIONS } from '../fixtures.ts';
import { SEED_IDS } from '../ids.ts';
import { seedE2eGuardians } from './guardians.ts';
import { seedE2eImpersonationSessions } from './impersonation.ts';
import { seedE2eSecondReseller } from './second-reseller.ts';
import { seedE2eStaff } from './staff.ts';
import { seedE2eStudents } from './students.ts';

export async function seedE2e(db: DrizzleDB): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Safety violation: E2E seed cannot run in production');
  }

  await seedDemo(db);

  await withAdmin(db, mkAdminCtx('seeder:e2e'), async (tx) => {
    await seedE2eStaff(tx, SEED_IDS.INSTITUTE_1);
    await seedE2eStudents(tx, SEED_IDS.INSTITUTE_1, SEED_IDS.ACADEMIC_YEAR_INST1);
    await seedAdmissionSequences(tx, SEED_IDS.INSTITUTE_1, SEED_ADMISSION_NUMBER_CONFIG.INST1, [
      SEED_ADMISSIONS.STUDENT_2,
      SEED_ADMISSIONS.STUDENT_3,
      SEED_ADMISSIONS.STUDENT_4,
      SEED_ADMISSIONS.STUDENT_5,
    ]);
    await seedE2eGuardians(tx, SEED_IDS.INSTITUTE_1);
    await seedE2eImpersonationSessions(tx);
    await seedE2eSecondReseller(tx);
  });
}
