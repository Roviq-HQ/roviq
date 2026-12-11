import { SYSTEM_USER_ID } from '../../constants.ts';
import { createDefaultCertificateTemplates } from '../../institute-default-certificate-templates.ts';
import type { DrizzleDB } from '../../providers.ts';
import { mkAdminCtx, withAdmin } from '../../tenant-db.ts';
import { seedAdmissionSequences } from '../admission-sequences.ts';
import { seedEssential } from '../essential/index.ts';
import { SEED_ADMISSION_NUMBER_CONFIG, SEED_ADMISSIONS } from '../fixtures.ts';
import { SEED_IDS } from '../ids.ts';
import { linkSubjectsToStructure, seedAcademicStructure, seedSubjects } from './academics.ts';
import { seedAttendanceAndLeaves } from './attendance.ts';
import {
  INST1_STANDARDS,
  INST1_SUBJECT_MAPPINGS,
  INST1_SUBJECTS,
  INST2_STANDARDS,
  INST2_SUBJECT_MAPPINGS,
  INST2_SUBJECTS,
} from './data/index.ts';
import { seedExaminations } from './examinations.ts';
import {
  seedBrandingAndConfigs,
  seedIdentifiersAndAffiliations,
  seedInstitutes,
  seedNotificationConfigs,
} from './institutes.ts';
import { seedDemoMultiChildGuardian } from './multi-child-guardian.ts';
import { seedDemoPrincipal } from './principal.ts';
import { seedPrivacyNotices } from './privacy-notices.ts';
import { seedDemoStaffProfiles } from './staff-profiles.ts';
import { seedDemoSubjectTeacher } from './subject-teacher.ts';
import { seedTimetable } from './timetable.ts';
import { seedInstituteRoles, seedUsersAndMemberships } from './users.ts';

export async function seedDemo(db: DrizzleDB): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Safety violation: Demo seed cannot run in production');
  }

  await seedEssential(db);

  await withAdmin(db, mkAdminCtx('seeder:demo'), async (tx) => {
    const { inst1, inst2 } = await seedInstitutes(tx);
    await seedBrandingAndConfigs(tx, inst1.id, inst2.id);
    await seedIdentifiersAndAffiliations(tx, inst1.id, inst2.id);
    await seedNotificationConfigs(tx, [inst1.id, inst2.id]);
    await seedPrivacyNotices(tx, [inst1.id, inst2.id]);
    for (const id of [inst1.id, inst2.id]) {
      await createDefaultCertificateTemplates(tx, id, SYSTEM_USER_ID);
    }

    const ay1 = await seedAcademicStructure(
      tx,
      inst1.id,
      SEED_IDS.ACADEMIC_YEAR_INST1,
      INST1_STANDARDS,
      'Institute 1 (NEP)',
      new Date(),
    );
    const ay2 = await seedAcademicStructure(
      tx,
      inst2.id,
      SEED_IDS.ACADEMIC_YEAR_INST2,
      INST2_STANDARDS,
      'Institute 2 (Traditional)',
      new Date(),
    );

    const inst1SubjectIds = await seedSubjects(tx, inst1.id, INST1_SUBJECTS);
    const inst2SubjectIds = await seedSubjects(tx, inst2.id, INST2_SUBJECTS);

    if (ay1)
      await linkSubjectsToStructure(tx, inst1.id, ay1.id, inst1SubjectIds, INST1_SUBJECT_MAPPINGS);
    if (ay2)
      await linkSubjectsToStructure(tx, inst2.id, ay2.id, inst2SubjectIds, INST2_SUBJECT_MAPPINGS);

    const { roleIds, roleIds2 } = await seedInstituteRoles(tx, inst1.id, inst2.id);
    await seedUsersAndMemberships(tx, inst1.id, inst2.id, roleIds, roleIds2);
    await seedDemoStaffProfiles(tx, inst1.id);
    await seedDemoSubjectTeacher(tx, inst1.id, roleIds);
    await seedDemoPrincipal(tx, inst1.id, roleIds);

    await seedAttendanceAndLeaves(tx, inst1.id);
    await seedDemoMultiChildGuardian(tx, inst1.id, roleIds);
    await seedAdmissionSequences(tx, inst1.id, SEED_ADMISSION_NUMBER_CONFIG.INST1, [
      SEED_ADMISSIONS.STUDENT_1,
      SEED_ADMISSIONS.STUDENT_6,
      SEED_ADMISSIONS.STUDENT_7,
    ]);
    // Config (schemes/terms/co-scholastic) seeds for both institutes; the graded
    // exam chain only for inst1 (the institute with enrolled demo students).
    if (ay1) await seedExaminations(tx, inst1.id, ay1.id, true);
    if (ay2) await seedExaminations(tx, inst2.id, ay2.id, false);
    await seedTimetable(tx, inst1.id);
  });
}
