// libs/database/src/seed/demo/subject-teacher.ts
//
// subjectteacher1: a subject_teacher (not a class teacher) in Institute 1. The
// demo timetable seeder gives her the Hindi periods, which puts the section in
// her `assignedSections`.
import { type DefaultRole, DefaultRoles } from '@roviq/common-types';
import type { DrizzleDB } from '../../providers.ts';
import { SEED_CREDENTIALS, SEED_PERSON_NAMES } from '../fixtures.ts';
import { SEED_IDS } from '../ids.ts';
import { seedDemoStaffUser } from './staff-user.ts';

export async function seedDemoSubjectTeacher(
  tx: DrizzleDB,
  inst1Id: string,
  roleIds: Partial<Record<DefaultRole, string>>,
): Promise<void> {
  const roleId = roleIds[DefaultRoles.SubjectTeacher];
  if (!roleId) throw new Error(`Role "${DefaultRoles.SubjectTeacher}" not found in seeded roles`);

  await seedDemoStaffUser(tx, inst1Id, {
    userId: SEED_IDS.USER_SUBJECT_TEACHER,
    membershipId: SEED_IDS.MEMBERSHIP_SUBJECT_TEACHER_INST1,
    staffProfileId: SEED_IDS.STAFF_PROFILE_SUBJECT_TEACHER,
    roleId,
    credentials: SEED_CREDENTIALS.SUBJECT_TEACHER,
    email: 'subjectteacher1@svm-ggn.edu.in',
    name: SEED_PERSON_NAMES.SUBJECT_TEACHER,
    gender: 'FEMALE',
    employeeId: 'SVM/STAFF/004',
    designation: 'PRT Hindi',
    dateOfJoining: '2023-06-15',
  });
}
